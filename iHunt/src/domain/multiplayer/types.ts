import type { Mode } from "../game/engine";

export type MatchPlayer = {
  user_id: string;
  display_name: string;
  lives: number;
  score: number;
  forfeited: boolean;
  submitted: boolean;
};
export type MatchEntry = {
  id: string;
  is_mine: boolean;
  rejected: boolean;
  review_status?: "pending" | "matches" | "does_not_match" | "uncertain" | "unavailable" | null;
  review_reason?: string | null;
  author_id: string | null;
  author_name: string | null;
};
export type MatchSnapshot = {
  id: string;
  mode: Mode;
  status: "active" | "finished" | "abandoned";
  round_number: number;
  max_rounds: number;
  timer: number;
  players: MatchPlayer[];
  server_now: string;
  winners: string[];
  outcome: "winner" | "shared" | "draw" | "abandoned" | null;
  media_expires_at: string | null;
  round: {
    id: string;
    prompt: string;
    phase: "countdown" | "submission" | "review" | "voting" | "summary";
    starts_at: string;
    deadline: string;
    entries: MatchEntry[];
    my_vote: string | null;
    results:
      | {
          user_id: string;
          display_name: string;
          life_lost: number;
          points_added: number;
          status:
            "forfeited" | "spectator" | "missing" | "rejected" | "accepted";
        }[]
      | null;
  };
};
