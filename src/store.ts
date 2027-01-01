import {
  DataSource,
  Entity,
  Column,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  Index,
} from "typeorm";
import {
  Injectable,
  ConflictException,
  BadRequestException,
} from "@nestjs/common";
import { createClient } from "redis";
import { Command, State, decide, opening, view } from "./folio";
import { collection, model } from "./evidence";
import { Counter } from "prom-client";

@Entity()
export class Folio {
  @PrimaryColumn() id!: string;
  @Column("simple-json") state!: State;
}

@Entity()
@Index(["folio", "version"], { unique: true })
@Index(["folio", "key"], { unique: true })
export class Decision {
  @PrimaryGeneratedColumn() seq!: number;
  @Column() folio!: string;
  @Column() version!: number;
  @Column() actor!: string;
  @Column() key!: string;
  @Column("simple-json") command!: Command;
  @Column("simple-json") snapshot!: State;
  @Column({ default: "flood" }) collectionName!: string;
  @Column({ default: "logit-1" }) modelVersion!: string;
  @Column() at!: string;
}

const url = process.env.DATABASE_URL;
const common = { entities: [Folio, Decision], synchronize: !url };
export const db = new DataSource(
  url
    ? { type: "postgres", url, ...common }
    : {
        type: "sqljs",
        location: process.env.DB_FILE || "palimpsest.sqlite",
        autoSave: true,
        ...common,
      },
);

const hits = new Counter({
  name: "palimpsest_cache_reads_total",
  help: "Read paths",
  labelNames: ["result"],
});

const commits = new Counter({
  name: "palimpsest_decisions_total",
  help: "Decisions",
  labelNames: ["action"],
});

const cache = process.env.REDIS_URL
  ? createClient({ url: process.env.REDIS_URL, disableOfflineQueue: true })
  : null;
cache?.on("error", () => console.warn("Cache offline"));

export async function init() {
  await db.initialize();
  if (cache)
    void cache.connect().catch(() => console.warn("Cache unavailable"));
}

function sameCommand(a: Command, b: Command): boolean {
  return (
    a.action === b.action &&
    a.version === b.version &&
    (a.test ?? "") === (b.test ?? "") &&
    (a.answer ?? "") === (b.answer ?? "") &&
    (a.reason ?? "") === (b.reason ?? "")
  );
}

@Injectable()
export class Ledger {
  private tail = Promise.resolve();

  async events(id: string) {
    return db
      .getRepository(Decision)
      .find({ where: { folio: id }, order: { version: "ASC" } });
  }

  async read(id: string, cut?: number) {
    if (cut !== undefined) {
      if (!Number.isInteger(cut) || cut < 0) {
        throw new BadRequestException("Unknown version");
      }
      const histKey = `folio:${id}:v:${cut}`;
      const cachedHist = cache?.isReady
        ? await cache.get(histKey).catch(() => null)
        : null;
      if (cachedHist) {
        hits.inc({ result: "hit" });
        return JSON.parse(cachedHist);
      }
      hits.inc({ result: "miss" });
      const liveState =
        (await db.getRepository(Folio).findOneBy({ id }))?.state ?? opening();
      if (cut > liveState.version) {
        throw new BadRequestException("Unknown version");
      }
      const state =
        cut === 0
          ? opening()
          : ((
              await db
                .getRepository(Decision)
                .findOneBy({ folio: id, version: cut })
            )?.snapshot ?? opening());
      const data = view(state);
      if (cache?.isReady) {
        await cache
          .set(histKey, JSON.stringify(data), { EX: 300 })
          .catch(() => null);
      }
      return data;
    }

    const liveKey = `folio:${id}:live`;
    const cached = cache?.isReady
      ? await cache.get(liveKey).catch(() => null)
      : null;
    if (cached) {
      hits.inc({ result: "hit" });
      return JSON.parse(cached);
    }
    hits.inc({ result: "miss" });
    const state =
      (await db.getRepository(Folio).findOneBy({ id }))?.state ?? opening();
    const data = view(state);
    if (cache?.isReady) {
      await cache
        .set(liveKey, JSON.stringify(data), { EX: 20 })
        .catch(() => null);
    }
    return data;
  }

  async apply(id: string, c: Command, actor: string) {
    const run = () =>
      db.transaction(async (manager) => {
        const repo = manager.getRepository(Folio);
        if (url) {
          // Lock order: 1) advisory lock on folio id, 2) pessimistic_write on folio row, 3) decision insert
          await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
            id,
          ]);
        }
        let folio = await repo.findOne({
          where: { id },
          ...(url ? { lock: { mode: "pessimistic_write" as const } } : {}),
        });
        if (!folio) folio = repo.create({ id, state: opening() });
        const journal = manager.getRepository(Decision);
        const prev = await journal.findOneBy({ folio: id, key: c.key });
        if (prev) {
          if (prev.actor !== actor || !sameCommand(prev.command, c)) {
            throw new ConflictException("Key taken");
          }
          return view(prev.snapshot);
        }
        folio.state = decide(folio.state, c, actor);
        await repo.save(folio);
        await journal.insert({
          folio: id,
          version: folio.state.version,
          key: c.key,
          actor,
          command: c,
          snapshot: folio.state,
          collectionName: collection.name,
          modelVersion: model.version,
          at: new Date().toISOString(),
        });
        return view(folio.state);
      });

    const op = url ? run() : this.tail.then(run);
    if (!url)
      this.tail = op.then(
        () => {},
        () => {},
      );
    const state = await op;
    commits.inc({ action: c.action });
    if (cache?.isReady) {
      await cache.del(`folio:${id}:live`).catch(() => null);
    }
    return state;
  }
}
