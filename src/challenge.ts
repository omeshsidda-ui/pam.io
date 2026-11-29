export interface ChallengeTarget {
  score: number;
  by: string;
  skin: number;
}

const MAX_SCORE = 9_999_999;
const MAX_BY_LEN = 16;

function sanitizeChallenger(raw: string | null | undefined): string {
  if (!raw) return "Challenger";
  const cleaned = raw
    .replace(/<[^>]*>/g, "")
    .replace(/[<>]/g, "")
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_BY_LEN)
    .trim();
  return cleaned || "Challenger";
}

function clampSkin(raw: number, maxSkins: number): number {
  if (!Number.isFinite(raw) || !Number.isFinite(maxSkins)) return 0;
  const maxIndex = Math.max(0, Math.floor(maxSkins) - 1);
  return Math.max(0, Math.min(maxIndex, Math.floor(raw)));
}

export function parseChallenge(
  search: string,
  maxSkins: number,
): ChallengeTarget | null {
  const params = new URLSearchParams(search);
  const rawScore = params.get("challenge");
  if (!rawScore || !rawScore.trim()) return null;

  const parsedScore = Number(rawScore);
  if (!Number.isFinite(parsedScore) || parsedScore <= 0) return null;

  const score = Math.min(MAX_SCORE, Math.max(1, Math.floor(parsedScore)));
  const by = sanitizeChallenger(params.get("by"));

  const rawSkin = params.get("skin");
  const parsedSkin =
    rawSkin === null || rawSkin.trim() === "" ? 0 : Number(rawSkin);
  const skin = clampSkin(parsedSkin, maxSkins);

  return { score, by, skin };
}

export function buildChallengeUrl(
  href: string,
  opts: { score: number; by: string; skin: number },
): string {
  const url = new URL(href);
  url.search = "";
  url.hash = "";

  const score = Number.isFinite(opts.score)
    ? Math.min(MAX_SCORE, Math.max(1, Math.floor(opts.score)))
    : 1;
  const by = sanitizeChallenger(opts.by);
  const skin = Number.isFinite(opts.skin)
    ? Math.max(0, Math.floor(opts.skin))
    : 0;

  url.searchParams.set("challenge", String(score));
  url.searchParams.set("by", by);
  url.searchParams.set("skin", String(skin));
  return url.toString();
}

export function formatChallengeBanner(
  target: ChallengeTarget,
  beaten = false,
): string {
  return beaten
    ? `Beat ${target.by}'s ${target.score.toLocaleString()} — Beaten!`
    : `Beat ${target.by}'s ${target.score.toLocaleString()}!`;
}
