import {
  reservePhoto,
  submitPhoto,
  type PreparedPhoto,
  type PhotoUploadStage,
  type UploadTicket,
} from "../../infrastructure/multiplayer/service";

import type { Party } from "../../infrastructure/party/service";

export type SubmissionStage = "reserving" | PhotoUploadStage;

export async function submitGamePhoto(
  roundId: string,
  photo: PreparedPhoto,
  existingTicket: UploadTicket | null,
  onStage?: (stage: SubmissionStage) => void,
  onTicketReserved?: (ticket: UploadTicket) => void,
): Promise<Party> {
  onStage?.("reserving");

  const ticket = existingTicket ?? (await reservePhoto(roundId));

  if (!existingTicket) {
    onTicketReserved?.(ticket);
  }

  return submitPhoto(roundId, photo, ticket, onStage);
}
