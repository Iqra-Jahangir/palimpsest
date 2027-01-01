import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import {
  IsString,
  Length,
  Matches,
  Min,
  IsOptional,
  IsInt,
  IsIn,
} from "class-validator";
import {
  Position,
  collection,
  analyse,
  remaining,
  explainFinding,
} from "./evidence";

export class Login {
  @IsIn(["curator", "examiner", "historian"]) name!: string;
  @IsString() @Length(8, 120) password!: string;
}

export class CheckDto {
  @IsString() key!: string;
}

export class Command {
  @Matches(/^[A-Za-z0-9_-]{1,80}$/) key!: string;
  @IsInt() @Min(0) version!: number;
  @IsIn(["open", "authorise", "record", "revise", "submit", "publish"])
  action!: string;
  @IsOptional() @IsString() test?: string;
  @IsOptional() @IsIn(["yes", "no", "blank"]) answer?: string;
  @IsOptional() @IsString() reason?: string;
}

export type State = Position & {
  phase: string;
  version: number;
  pending: string;
};

export function opening(): State {
  return {
    phase: "Sealed",
    version: 0,
    pending: "",
    budget: collection.budget,
    readings: [],
  };
}

function validateActionPayload(c: Command) {
  switch (c.action) {
    case "open":
    case "submit":
    case "publish":
      if (
        c.test !== undefined ||
        c.answer !== undefined ||
        c.reason !== undefined
      ) {
        throw new BadRequestException("Unexpected payload for action");
      }
      break;
    case "authorise":
      if (!c.test || c.answer !== undefined || c.reason !== undefined) {
        throw new BadRequestException("Authorise requires test only");
      }
      break;
    case "record":
      if (!c.test || !c.answer || c.reason !== undefined) {
        throw new BadRequestException("Record requires test and answer only");
      }
      break;
    case "revise":
      if (!c.test || !c.answer || !c.reason?.trim()) {
        throw new BadRequestException(
          "Revise requires test, answer and reason",
        );
      }
      break;
  }
}

export function decide(before: State, c: Command, actor: string) {
  const role =
    c.action === "record" || c.action === "revise"
      ? "examiner"
      : c.action === "publish"
        ? "historian"
        : "curator";
  if (actor !== role) throw new ForbiddenException();
  validateActionPayload(c);
  if (c.version !== before.version)
    throw new ConflictException("Version conflict");
  const s = structuredClone(before);
  if (s.phase === "Sealed" && c.action === "open") {
    s.phase = "Study";
  } else if (s.phase === "Study" && c.action === "authorise") {
    if (analyse(s.readings).verdict === "Conflict") {
      throw new ConflictException("Conflict suspends new authorisations");
    }
    const t = remaining(s).find((t) => t.id === c.test);
    if (!t) throw new BadRequestException("Inspection unavailable");
    s.pending = t.id;
    s.budget -= t.cost;
    s.phase = "Pending";
  } else if (s.phase === "Pending" && c.action === "record") {
    if (!c.answer || c.test !== s.pending)
      throw new BadRequestException("Check pending inspection");
    if (c.answer === "blank" && s.readings.some((r) => r.answer === "blank")) {
      throw new ConflictException("At most one blank may occur per folio");
    }
    s.readings.push({ test: s.pending, answer: c.answer, revision: 1 });
    s.pending = "";
    s.phase = "Study";
  } else if (s.phase === "Study" && c.action === "revise") {
    const r = s.readings.find((x) => x.test === c.test);
    if (!r || !c.answer || !c.reason?.trim())
      throw new BadRequestException("Reading and reason required");
    if (r.answer === "blank")
      throw new BadRequestException("A blank cannot be turned into evidence");
    if (c.answer === "blank")
      throw new BadRequestException("Revision must specify yes or no");
    if (c.answer === r.answer)
      throw new BadRequestException(
        "Revision must change to the opposite answer",
      );
    r.answer = c.answer;
    r.revision++;
  } else if (c.action === "submit" && s.phase === "Study") {
    s.phase = "Review";
  } else if (c.action === "publish" && s.phase === "Review") {
    s.phase = "Published";
  } else {
    throw new ConflictException("Action unavailable");
  }
  s.version++;
  return s;
}

export function view(s: State) {
  return {
    ...s,
    available: remaining(s).map((t) => t.id),
    usedPatches: collection.tests
      .filter(
        (t) => s.readings.some((r) => r.test === t.id) || s.pending === t.id,
      )
      .flatMap((t) => t.patches),
    finding: analyse(s.readings),
    explanation: explainFinding(s.readings),
  };
}
