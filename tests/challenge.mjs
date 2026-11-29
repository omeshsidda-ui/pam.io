import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let server;
let mod;

before(async () => {
  server = await createServer({
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, entries: [] },
  });
  mod = await server.ssrLoadModule("/src/challenge.ts");
});

after(async () => {
  if (server) await server.close();
});

test("parseChallenge parses valid query params", () => {
  const { parseChallenge } = mod;
  assert.deepEqual(parseChallenge("?challenge=2450&by=Omesh&skin=5", 16), {
    score: 2450,
    by: "Omesh",
    skin: 5,
  });
});

test("parseChallenge returns null for missing, <=0, NaN, or non-numeric scores", () => {
  const { parseChallenge } = mod;
  assert.equal(parseChallenge("", 16), null);
  assert.equal(parseChallenge("?by=Omesh", 16), null);
  assert.equal(parseChallenge("?challenge=0&by=Omesh", 16), null);
  assert.equal(parseChallenge("?challenge=-120&by=Omesh", 16), null);
  assert.equal(parseChallenge("?challenge=NaN&by=Omesh", 16), null);
  assert.equal(parseChallenge("?challenge=abc&by=Omesh", 16), null);
  assert.equal(parseChallenge("?challenge=Infinity&by=Omesh", 16), null);
});

test("parseChallenge clamps score to [1, 9999999] and skin to [0, maxSkins - 1]", () => {
  const { parseChallenge } = mod;
  assert.deepEqual(parseChallenge("?challenge=99999999&skin=99", 16), {
    score: 9999999,
    by: "Challenger",
    skin: 15,
  });
  assert.deepEqual(parseChallenge("?challenge=0.8&skin=-3", 16), {
    score: 1,
    by: "Challenger",
    skin: 0,
  });
  assert.deepEqual(parseChallenge("?challenge=420&skin=notanumber", 16), {
    score: 420,
    by: "Challenger",
    skin: 0,
  });
});

test("parseChallenge sanitizes HTML, control chars, collapses whitespace, and limits length to 16", () => {
  const { parseChallenge } = mod;
  assert.deepEqual(
    parseChallenge("?challenge=500&by=%3Cb%3E%20Alice%0A%09%20Bob%20%3C%2Fb%3E", 16),
    {
      score: 500,
      by: "Alice Bob",
      skin: 0,
    },
  );
  assert.deepEqual(
    parseChallenge("?challenge=500&by=%3Cscript%3Ealert(1)%3C%2Fscript%3E", 16),
    {
      score: 500,
      by: "alert(1)",
      skin: 0,
    },
  );
  assert.deepEqual(
    parseChallenge("?challenge=500&by=%3Cimg%20src%3Dx%3E", 16),
    {
      score: 500,
      by: "Challenger",
      skin: 0,
    },
  );
  assert.deepEqual(
    parseChallenge("?challenge=500&by=VeryLongChallengerNameHere", 16),
    {
      score: 500,
      by: "VeryLongChalleng",
      skin: 0,
    },
  );
});

test("buildChallengeUrl builds clean URL preserving subpath and round-trips through parseChallenge", () => {
  const { buildChallengeUrl, parseChallenge } = mod;
  const built = buildChallengeUrl(
    "https://portal.example.com/embed/pam-test/?challenge=10&old=1#hash",
    { score: 1500, by: "<b>Rae   Lee</b>", skin: 3 },
  );
  const parsedUrl = new URL(built);
  assert.equal(parsedUrl.origin, "https://portal.example.com");
  assert.equal(parsedUrl.pathname, "/embed/pam-test/");
  assert.equal(parsedUrl.hash, "");
  assert.equal(parsedUrl.searchParams.get("old"), null);
  assert.deepEqual(parseChallenge(parsedUrl.search, 16), {
    score: 1500,
    by: "Rae Lee",
    skin: 3,
  });
});

test("parseChallenge handles maxSkins = NaN by defaulting skin to 0", () => {
  const { parseChallenge } = mod;
  assert.deepEqual(parseChallenge("?challenge=420&by=Omesh&skin=5", Number.NaN), {
    score: 420,
    by: "Omesh",
    skin: 0,
  });
});

test("formatChallengeBanner formats challenger name and localized score", () => {
  const { formatChallengeBanner } = mod;
  assert.equal(
    formatChallengeBanner({ score: 2450, by: "Omesh", skin: 5 }),
    `Beat Omesh's ${(2450).toLocaleString()}!`,
  );
  assert.equal(
    formatChallengeBanner({ score: 2450, by: "Omesh", skin: 5 }, true),
    `Beat Omesh's ${(2450).toLocaleString()} — Beaten!`,
  );
});
