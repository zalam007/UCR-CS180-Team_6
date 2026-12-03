export type Mode = "album" | "live" | "battle";
export type Phase =
  "lobby" | "submission" | "reveal" | "voting" | "summary" | "over";

export type Powerup = "extraLife" | "extraTime" | "skipRound" | "shield";

export const powerupInfo: Record<
  Powerup,
  { label: string; description: string }
> = {
  extraLife: { label: "Extra Life", description: "Gain 1 life (up to the max)." },
  extraTime: {
    label: "Extra Time",
    description: "Add 15 seconds to the submission timer.",
  },
  skipRound: {
    label: "Skip Round",
    description: "Sit this round out without losing a life.",
  },
  shield: { label: "Shield", description: "Block one life loss this round." },
};

// Lives never change in battle mode, so only extraTime does anything there.
export function powerupPool(mode: Mode): Powerup[] {
  return mode === "battle"
    ? ["extraTime"]
    : ["extraLife", "extraTime", "skipRound", "shield"];
}

// The most powerups a player can hold at once.
export const MAX_POWERUPS = 2;

export type Player = {
  id: string;
  name: string;
  color: string;
  lives: number;
  score: number;
  departed?: boolean;
  photo?: string;
  photoAt?: number; // when the photo was submitted; breaks ties for the powerup award
  review?: "checking" | "accepted" | "rejected" | "unavailable";
  powerups: Powerup[]; // inventory (at most MAX_POWERUPS)
  shielded?: boolean; // shield active this round
  skipped?: boolean; // sitting out this round
};
export type Game = {
  mode: Mode;
  phase: Phase;
  round: number;
  timer: number;
  maxLives: number;
  rounds: number;
  deadline: number;
  players: Player[];
  code: string;
  host: string;
  applied: boolean;
  powerups: boolean; // setting: are powerups enabled?
  difficulty: Difficulty; // setting: which prompt tier to draw from
  // Who won this round's powerup. powerup is null when the winner's inventory was full.
  award: { id: string; powerup: Powerup | null } | null;
  votes: Record<string, string>;
  // Accept/reject judgments: photo owner id -> reviewer id -> accepted?
  judgments: Record<string, Record<string, boolean>>;
};
export type Difficulty = "easy" | "medium" | "hard" | "mixed";
export type PromptTier = Exclude<Difficulty, "mixed">;

export const difficultyInfo: Record<Difficulty, { label: string; blurb: string }> = {
  easy: { label: "Easy", blurb: "Common things, easy to spot." },
  medium: { label: "Medium", blurb: "Needs a little looking." },
  hard: { label: "Hard", blurb: "Tricky, specific, or creative." },
  mixed: { label: "Mixed", blurb: "Starts easy, gets harder each round." },
};

export const promptTiers: Record<PromptTier, string[]> = {
  easy: [
    "Find something orange.",
    "Find something round.",
    "Find something that makes you smile.",
    "Find something red.",
    "Find a flower.",
    "Find a tree.",
    "Find a mountain.",
    "Find a building.",
    "Find a street sign.",
    "Find a book.",
    "Find a dog.",
    "Find a table.",
    "Find a car.",
    "Find an instrument.",
    "Find a fruit.",
    "Find a cup.",
    "Find a chair.",
    "Find a window.",
    "Find a door.",
    "Find a hat.",
    "Find a backpack.",
    "Find a clock.",
    "Find a bicycle.",
    "Find a green leaf.",
    "Find a lamp.",
    "Find a spoon.",
    "Find a pillow.",
    "Find a bottle.",
    "Find a blue object.",
    "Find something yellow.",
    "Find a bench.",
    "Find a fence.",
    "Find a traffic cone.",
    "Find a trash can.",
    "Find a sidewalk.",
    "Find a rock.",
    "Find a bush.",
    "Find a cloud.",
    "Find a sign with an arrow.",
    "Find a parking space.",
    "Find a pair of sunglasses.",
    "Find a key.",
    "Find a pen.",
    "Find a notebook.",
    "Find a phone charger.",
    "Find a towel.",
    "Find a sock.",
    "Find a plate.",
    "Find a bowl.",
    "Find a fork.",
    "Find a box.",
    "Find a basket.",
    "Find a mirror.",
    "Find a jacket.",
    "Find an umbrella.",
    "Find a ball.",
    "Find a toy.",
    "Find a candle.",
    "Find a soap dispenser.",
    "Find a purple object.",
    "Take a selfie while making a silly face.",
    "Take a selfie with exactly one friend (two people total).",
    "Take a selfie with exactly two friends (three people total).",
    "Photograph someone frowning dramatically.",
    "Photograph someone laughing.",
    "Take a selfie with your tongue sticking out.",
    "Photograph someone giving two thumbs up.",
    "Photograph someone making a heart with their hands.",
    "Take a photo of yourself wearing a funny hat.",
    "Photograph someone pretending to be asleep.",
    "Take a selfie with your best surprised face.",
    "Photograph someone striking a superhero pose.",
    "Pose like you've just been caught doing something naughty.",
    "Photograph someone pretending to sneak a cookie.",
    "Photograph someone winking at the camera.",
  ],
  medium: [
    "Find something made of wood.",
    "Find something with a face on it.",
    "Find something with writing on it.",
    "Find something shiny.",
    "Find two things that are the same color.",
    "Find something you use every day.",
    "Find something with wheels.",
    "Find a bird.",
    "Find something soft.",
    "Find something with stripes.",
    "Find something you could eat for breakfast.",
    "Find a number somewhere.",
    "Find something that is taller than you.",
    "Find something with a handle.",
    "Find a pair of shoes.",
    "Find something with a zipper.",
    "Find something with a label.",
    "Find a stack of three objects.",
    "Find something transparent.",
    "Find something shaped like a heart.",
    "Find something made of metal.",
    "Find something with buttons.",
    "Find a plant in a container.",
    "Find two objects of different sizes.",
    "Find something that casts a shadow.",
    "Find something with a curved edge.",
    "Find a picture of an animal.",
    "Find something with a lid.",
    "Find something with a colorful pattern.",
    "Find something used for drawing.",
    "Find a leaf with a jagged edge.",
    "Find a flower with at least five petals.",
    "Find a tree with visible roots above the ground.",
    "Find a bench made of two different materials.",
    "Find a sign showing both words and a picture.",
    "Find a bicycle with a basket.",
    "Find a door with a round window.",
    "Find a brick wall with a different-colored brick.",
    "Find a puddle with something reflected in it.",
    "Find a fence with a plant growing through it.",
    "Find two different types of leaves in one photo.",
    "Find a drain cover with a pattern.",
    "Find a staircase with a handrail.",
    "Find a street sign with two street names.",
    "Find a parked vehicle with a roof rack.",
    "Find a window with shutters.",
    "Find a mailbox with a number on it.",
    "Find a wall with peeling paint.",
    "Find a plant with both green and brown leaves.",
    "Find a shadow crossing a painted line.",
    "Find a cup with a picture printed on it.",
    "Find a book with an animal on its cover.",
    "Find a piece of clothing with at least three buttons.",
    "Find a container with a handwritten label.",
    "Find a tool with a rubber grip.",
    "Find a woven basket.",
    "Find a shoe with two different colors of laces.",
    "Find an object with a visible repair.",
    "Find a package with a recycling symbol.",
    "Find a surface with a checkerboard pattern.",
    "Take a selfie with exactly three friends (four people total).",
    "Take a selfie with exactly four friends (five people total).",
    "Photograph two friends making opposite facial expressions.",
    "Take a group photo where everyone makes a silly face.",
    "Photograph a friend pretending to be a statue.",
    "Photograph two friends doing a high five.",
    "Take a photo with someone you have a crush on.",
    "Photograph a party with decorations and people celebrating.",
    "Photograph someone dancing with their arms in the air.",
    "Take a photo where two friends copy the same pose.",
    "Photograph someone pretending a banana is a phone.",
    "Take a photo where you pretend to hold a distant building.",
    "Photograph someone wearing sunglasses indoors.",
    "Take a group photo where everyone points at the same person.",
    "Photograph two friends pretending to have a very serious meeting.",
  ],
  hard: [
    "Find a reflection of yourself.",
    "Find three of the same thing in one shot.",
    "Find something older than you.",
    "Find a shadow that looks like something else.",
    "Find something with a repeating pattern.",
    "Find something that is both blue and round.",
    "Find something that could fit in your pocket but isn't.",
    "Find something that tells you the time.",
    "Find something you would find in a toolbox.",
    "Find a perfectly straight line.",
    "Find something that has more than five colors.",
    "Find something that is hiding in plain sight.",
    "Find a symbol or logo you can name.",
    "Find something that makes noise.",
    "Find something that has been recycled or reused.",
    "Find a reflection in a window.",
    "Find a triangle inside a circle.",
    "Find four different colors in one photo.",
    "Find something with both numbers and letters.",
    "Find two objects that make a matching pair.",
    "Find something with a natural pattern.",
    "Find three objects arranged from smallest to largest.",
    "Find something that is both wooden and painted.",
    "Find something with a pattern of dots.",
    "Find an object reflected in a mirror.",
    "Find something with more than one handle.",
    "Find two different textures in one photo.",
    "Find a square next to something round.",
    "Find something that shows a date.",
    "Find a line of at least four objects.",
    "Photograph a bridge with no cars on it.",
    "Find a building that looks like a castle.",
    "Find a stone archway with a path visible through it.",
    "Photograph an outdoor staircase with at least ten steps and nobody on it.",
    "Find a clock mounted on the outside of a building.",
    "Photograph a building reflected in a pond, fountain, or puddle.",
    "Find a statue overlooking a body of water.",
    "Find a tree growing through a gap in a stone or brick wall.",
    "Find the year a building was built carved into its exterior.",
    "Photograph a mural.",
    "Find a gazebo or pavilion with a pointed roof.",
    "Photograph a building framed by two trees in a single shot.",
    "Photograph a row of at least five bicycles in one shot.",
    "Find a sundial with its shadow visible.",
    "Photograph a spiral staircase from the ground.",
    "Find a mosaic made from at least three colors of tile.",
    "Find a fountain with water visibly flowing over two levels.",
    "Photograph a bird perched on a statue.",
    "Find a window reflecting another window.",
    "Photograph three different kinds of transportation in one shot.",
    "Find a tree with a trunk that splits into at least three branches near the ground.",
    "Photograph a tunnel with daylight visible at both ends.",
    "Find a plaque with both a person's name and a year.",
    "Find a rooftop with a weather vane shaped like an animal.",
    "Photograph a staircase and its reflection in the same shot.",
    "Find a doorway with a carved animal above it.",
    "Photograph a flowering vine growing over an arch.",
    "Find a wall covered in ivy with one window still visible.",
    "Photograph two overlapping shadows from different objects.",
    "Find a circular window in a brick building.",
    "Take a selfie with exactly five friends (six people total).",
    "Take a selfie with exactly six friends (seven people total).",
    "Photograph a concert with both the performers and audience visible.",
    "Photograph a theme park with a ride and its entrance sign in one shot.",
    "Take a group photo where exactly three people are frowning and everyone else is smiling.",
    "Photograph four friends posing like members of a band on an album cover.",
    "Take a photo where three friends recreate the same emoji face.",
    "Photograph a party where at least five people wear matching accessories.",
    "Take a photo of two friends forming a heart together with their arms.",
    "Take a group photo where everyone balances on one foot.",
    "Photograph someone pretending to lift a much larger object using perspective.",
    "Take a photo where two friends appear to fit in the palm of your hand.",
    "Photograph three friends arranged to look like a three-headed monster.",
    "Take a group photo where each person makes a different animal pose.",
    "Photograph a concert crowd with at least three raised hands visible.",
  ],
};

// Flat list of every prompt, kept for anything that imports `prompts`.
export const prompts = [
  ...promptTiers.easy,
  ...promptTiers.medium,
  ...promptTiers.hard,
];

// Which tier a round draws from. "mixed" ramps up: rounds 1-2 easy,
// 3-4 medium, 5+ hard.
export function promptTier(difficulty: Difficulty, round: number): PromptTier {
  if (difficulty !== "mixed") return difficulty;
  return round <= 2 ? "easy" : round <= 4 ? "medium" : "hard";
}

// The prompt for a round. Deterministic, so every screen shows the same one.
export function promptFor(g: Pick<Game, "difficulty" | "round">): string {
  const list = promptTiers[promptTier(g.difficulty, g.round)];
  return list[(g.round - 1) % list.length];
}
export function createGame(mode: Mode, name = "Guest"): Game {
  return {
    mode,
    phase: "lobby",
    round: 1,
    timer: mode === "album" ? 30 : 60,
    maxLives: 3,
    rounds: 5,
    deadline: 0,
    code: "",
    host: "0",
    applied: false,
    powerups: false,
    difficulty: "mixed",
    award: null,
    votes: {},
    judgments: {},
    players: [name].map((n, i) => ({
      id: String(i),
      name: n,
      color: ["#FFD85A", "#BDD9F2", "#FFBA95", "#C5D6B1"][i],
      lives: 3,
      score: 0,
      powerups: [],
    })),
  };
}
export type Action =
  | {
      type:
        | "start"
        | "close"
        | "settle"
        | "next"
        | "rematch"
        | "forfeit"
        | "leave-lobby";
    }
  | { type: "photo"; id: string; uri: string }
  | { type: "review"; id: string; result: NonNullable<Player["review"]> }
  | { type: "judge"; reviewer: string; target: string; accept: boolean }
  | { type: "vote"; voter: string; target: string }
  | { type: "powerup"; id: string; powerup: Powerup }
  | {
      type: "settings";
      timer: number;
      lives: number;
      rounds: number;
      powerups: boolean;
      difficulty?: Difficulty; // omit to keep the current difficulty
    };

// A photo is rejected only when more reviewers reject than accept.
// Ties mean accepted. With no judgments, use the recorded review.
export function isRejected(g: Game, p: Player): boolean {
  const votes = Object.entries(g.judgments[p.id] ?? {})
    .filter(([reviewer]) => !g.players.find((q) => q.id === reviewer)?.departed)
    .map(([, accept]) => accept);
  if (votes.length === 0) return p.review === "rejected";
  return votes.filter((v) => !v).length > votes.filter((v) => v).length;
}

const EXTRA_TIME_MS = 15_000;

// Who wins this round's powerup, or null.
// Album/Live: the first player whose photo was accepted.
// Battle: the player with the most votes this round (a tie goes to the earlier photo).
function roundWinner(g: Game, votes: [string, string][]): Player | null {
  const earliest = (list: Player[]) =>
    list.reduce<Player | null>(
      (best, p) =>
        !best || (p.photoAt ?? Infinity) < (best.photoAt ?? Infinity) ? p : best,
      null,
    );
  if (g.mode === "battle") {
    const tally = (p: Player) =>
      votes.filter(([, target]) => target === p.id).length;
    const entrants = g.players.filter((p) => p.photo && !p.departed);
    const top = Math.max(0, ...entrants.map(tally));
    return top > 0 ? earliest(entrants.filter((p) => tally(p) === top)) : null;
  }
  return earliest(
    g.players.filter((p) => p.photo && !p.departed && !isRejected(g, p)),
  );
}

export function reduceGame(
  g: Game,
  a: Action,
  now = Date.now(),
  rand: () => number = Math.random,
): Game {
  if (a.type === "leave-lobby" && g.phase === "lobby") {
    const players = g.players.filter((p) => p.id !== "0");
    return {
      ...g,
      players,
      host: g.host === "0" ? players[0]?.id || "" : g.host,
    };
  }
  if (a.type === "settings" && g.phase === "lobby")
    return {
      ...g,
      timer: a.timer,
      maxLives: a.lives,
      rounds: a.rounds,
      powerups: a.powerups,
      difficulty: a.difficulty ?? g.difficulty,
      players: g.players.map((p) => ({ ...p, lives: a.lives })),
    };
  if (a.type === "start" && g.phase === "lobby" && g.players.length >= 2)
    return {
      ...g,
      phase: "submission",
      deadline: now + g.timer * 1000,
    };
  if (a.type === "photo" && g.phase === "submission" && now < g.deadline)
    return {
      ...g,
      players: g.players.map((p) =>
        p.id === a.id &&
        !p.departed &&
        !p.skipped &&
        !p.photo &&
        (g.mode === "battle" || p.lives > 0)
          ? { ...p, photo: a.uri, photoAt: now }
          : p,
      ),
    };
  if (a.type === "close" && g.phase === "submission")
    return {
      ...g,
      phase: g.mode === "battle" ? "voting" : "reveal",
      deadline: now + (g.mode === "battle" ? 15 : 10) * 1000,
    };
  if (a.type === "review" && g.phase === "reveal")
    return {
      ...g,
      players: g.players.map((p) =>
        p.id === a.id &&
        p.id !== "0" &&
        p.photo &&
        ((!p.review && a.result === "checking" && now < g.deadline) ||
          (p.review === "checking" && a.result !== "checking"))
          ? { ...p, review: a.result }
          : p,
      ),
    };
  // Accept/reject: each opponent still playing judges each photo once.
  if (
    a.type === "judge" &&
    g.phase === "reveal" &&
    g.mode !== "battle" &&
    now < g.deadline &&
    a.reviewer !== a.target &&
    g.players.some((p) => p.id === a.reviewer && !p.departed && p.lives > 0) &&
    g.players.some((p) => p.id === a.target && p.photo && !p.departed) &&
    g.judgments[a.target]?.[a.reviewer] === undefined
  )
    return {
      ...g,
      judgments: {
        ...g.judgments,
        [a.target]: { ...g.judgments[a.target], [a.reviewer]: a.accept },
      },
    };
  if (
    a.type === "vote" &&
    g.phase === "voting" &&
    now < g.deadline &&
    a.voter !== a.target &&
    !g.votes[a.voter] &&
    g.players.some((p) => p.id === a.voter && !p.departed) &&
    g.players.filter((p) => p.photo).length >= 2 &&
    g.players.some((p) => p.id === a.target && p.photo && !p.departed)
  )
    return { ...g, votes: { ...g.votes, [a.voter]: a.target } };
  if (
    a.type === "powerup" &&
    g.powerups &&
    (g.phase === "submission" || g.phase === "reveal") &&
    now < g.deadline
  ) {
    const me = g.players.find((p) => p.id === a.id);
    if (!me || me.departed || (g.mode !== "battle" && me.lives <= 0)) return g;
    if (!me.powerups.includes(a.powerup)) return g;
    if (!powerupPool(g.mode).includes(a.powerup)) return g;

    // Per-powerup rules
    if (a.powerup === "extraTime" && g.phase !== "submission") return g;
    if (
      a.powerup === "skipRound" &&
      (g.phase !== "submission" || me.photo || me.skipped)
    )
      return g;
    if (a.powerup === "shield" && me.shielded) return g;
    if (a.powerup === "extraLife" && me.lives >= g.maxLives) return g; // don't waste it

    return {
      ...g,
      deadline:
        a.powerup === "extraTime" ? g.deadline + EXTRA_TIME_MS : g.deadline,
      players: g.players.map((p) => {
        if (p.id !== a.id) return p;
        // Consume one copy of the powerup.
        const i = p.powerups.indexOf(a.powerup);
        const powerups = [
          ...p.powerups.slice(0, i),
          ...p.powerups.slice(i + 1),
        ];
        switch (a.powerup) {
          case "extraLife":
            return { ...p, powerups, lives: Math.min(g.maxLives, p.lives + 1) };
          case "shield":
            return { ...p, powerups, shielded: true };
          case "skipRound":
            return { ...p, powerups, skipped: true };
          default: // extraTime: the effect is on the game deadline
            return { ...p, powerups };
        }
      }),
    };
  }
  if (
    a.type === "settle" &&
    ["reveal", "voting"].includes(g.phase) &&
    !g.applied &&
    !g.players.some((p) => p.review === "checking")
  ) {
    const departed = new Set(g.players.filter((p) => p.departed).map((p) => p.id));
    // Ignore votes from or for players who forfeited.
    const validVotes = Object.entries(g.votes).filter(
      ([voter, target]) => !departed.has(voter) && !departed.has(target),
    );
    const players = g.players.map((p) => {
      // Shielded or skipping players don't lose a life this round.
      const safe = p.shielded || p.skipped;
      return {
        ...p,
        lives:
          g.mode === "battle"
            ? p.lives
            : Math.max(
                0,
                p.lives - (!safe && (!p.photo || isRejected(g, p)) ? 1 : 0),
              ),
        score:
          p.score + validVotes.filter(([, target]) => target === p.id).length,
      };
    });
    // The round's winner (first accepted photo, or most votes in battle) earns one
    // random powerup, unless they already hold the maximum.
    let award: Game["award"] = null;
    let finalPlayers = players;
    if (g.powerups) {
      const winner = roundWinner(g, validVotes);
      const after = winner && players.find((p) => p.id === winner.id);
      if (winner && after) {
        if (after.powerups.length >= MAX_POWERUPS) {
          award = { id: winner.id, powerup: null };
        } else {
          // Skip Extra Life when the winner is already at full lives.
          const pool = powerupPool(g.mode).filter(
            (pu) => !(pu === "extraLife" && after.lives >= g.maxLives),
          );
          const powerup = pool[Math.floor(rand() * pool.length)];
          award = { id: winner.id, powerup };
          finalPlayers = players.map((p) =>
            p.id === winner.id
              ? { ...p, powerups: [...p.powerups, powerup] }
              : p,
          );
        }
      }
    }
    return {
      ...g,
      players: finalPlayers,
      award,
      applied: true,
      phase: "summary",
      deadline: now + 8_000,
    };
  }
  if (a.type === "next" && g.phase === "summary") {
    if (
      g.mode === "battle"
        ? g.round >= g.rounds
        : g.players.filter((p) => p.lives > 0).length <= 1
    )
      return { ...g, phase: "over" };
    // Clear last round's state. Powerups are only earned by winning a round.
    return {
      ...g,
      round: g.round + 1,
      phase: "submission",
      applied: false,
      award: null,
      votes: {},
      judgments: {},
      deadline: now + g.timer * 1000,
      players: g.players.map((p) => ({
        ...p,
        photo: undefined,
        photoAt: undefined,
        review: undefined,
        shielded: false,
        skipped: false,
      })),
    };
  }
  if (a.type === "rematch" && g.phase === "over")
    return {
      ...g,
      phase: "lobby",
      round: 1,
      applied: false,
      award: null,
      votes: {},
      judgments: {},
      deadline: 0,
      players: g.players.map((p) => ({
        ...p,
        departed: false,
        lives: g.maxLives,
        score: 0,
        photo: undefined,
        photoAt: undefined,
        review: undefined,
        powerups: [],
        shielded: false,
        skipped: false,
      })),
    };
  if (
    a.type === "forfeit" &&
    g.phase !== "lobby" &&
    g.phase !== "over"
  ) {
    const players = g.players.map((p) =>
      p.id === "0" ? { ...p, lives: 0, departed: true, photo: undefined } : p,
    );
    const remaining = players.filter(
      (p) => !p.departed && (g.mode === "battle" || p.lives > 0),
    );
    return {
      ...g,
      players,
      // Hand the host role to the first player still in the game.
      host:
        g.host === "0"
          ? (players.find((p) => !p.departed)?.id ?? g.host)
          : g.host,
      phase: remaining.length <= 1 ? "over" : g.phase,
    };
  }
  return g;
}