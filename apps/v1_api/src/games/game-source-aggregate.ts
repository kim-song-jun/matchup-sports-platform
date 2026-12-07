import { Prisma, V1GameSideKey, V1GameSourceType, V1VisibilityMode } from '@prisma/client';

type SideInput = { sideKey: 'HOME' | 'AWAY'; teamId?: string | null; displayNameSnapshot: string };
type ParticipantInput = {
  sideKey: 'HOME' | 'AWAY';
  userId?: string;
  displayNameSnapshot: string;
  jerseyNumber?: number;
  position?: string;
};

type CanonicalGameAggregateInput = {
  sourceType: typeof V1GameSourceType.TEAM_MATCH;
  sourceId: string;
  competitionConfigVersionId: string;
  state?: 'SCHEDULED' | 'CANCELLED';
  sides: readonly SideInput[];
  participants: readonly ParticipantInput[];
  periodCount: number;
  visibilityMode: V1VisibilityMode;
  createdAt?: Date;
  updatedAt?: Date;
};

/** Creates the canonical TeamMatch-owned game aggregate used by runtime and historical import. */
export async function persistCanonicalGameAggregate(
  tx: Prisma.TransactionClient,
  input: CanonicalGameAggregateInput,
  onIdentity?: (participantId: string, userId: string) => Promise<void>,
) {
  if (input.sourceType !== V1GameSourceType.TEAM_MATCH) {
    throw new Error('CANONICAL_GAME_SOURCE_REQUIRED');
  }

  const game = await tx.v1Game.create({
    data: {
      sourceType: V1GameSourceType.TEAM_MATCH,
      teamMatchId: input.sourceId,
      competitionConfigVersionId: input.competitionConfigVersionId,
      state: input.state,
      createdAt: input.createdAt,
      updatedAt: input.updatedAt,
    },
  });
  const sides = new Map<'HOME' | 'AWAY', { id: string; lineupId: string }>();
  if (input.sides.length > 0) {
    const sidePayloads = input.sides.map((sideInput) => ({
      gameId: game.id,
      sideKey: sideInput.sideKey as V1GameSideKey,
      teamId: sideInput.teamId ?? null,
      displayNameSnapshot: sideInput.displayNameSnapshot,
    }));
    const createdSides = typeof tx.v1GameSide.createManyAndReturn === 'function'
      ? await tx.v1GameSide.createManyAndReturn({
          data: sidePayloads,
          select: { id: true, sideKey: true },
        })
      : await createSequentially(sidePayloads, (data) =>
          tx.v1GameSide.create({ data, select: { id: true, sideKey: true } }),
        );

    const lineupPayloads = createdSides.map((side) => ({
      gameId: game.id,
      sideId: side.id,
      revision: 1,
    }));
    const createdLineups = typeof tx.v1GameLineup.createManyAndReturn === 'function'
      ? await tx.v1GameLineup.createManyAndReturn({
          data: lineupPayloads,
          select: { id: true, sideId: true },
        })
      : await createSequentially(lineupPayloads, (data) =>
          tx.v1GameLineup.create({ data, select: { id: true, sideId: true } }),
        );

    const lineupBySideId = new Map(createdLineups.map((lineup) => [lineup.sideId, lineup.id]));
    for (const side of createdSides) {
      const lineupId = lineupBySideId.get(side.id);
      if (!lineupId) throw new Error('SIDE_LINEUP_INVALID');
      sides.set(side.sideKey, { id: side.id, lineupId });
    }
  }

  const participantPayloads = input.participants.map((participant) => {
    const side = sides.get(participant.sideKey);
    if (!side) throw new Error('PARTICIPANT_INVALID');
    return {
      gameId: game.id,
      sideId: side.id,
      lineupId: side.lineupId,
      userId: participant.userId,
      displayNameSnapshot: participant.displayNameSnapshot,
      jerseyNumber: participant.jerseyNumber,
      position: participant.position,
    };
  });
  if (participantPayloads.length > 0) {
    const createdParticipants = typeof tx.v1GameParticipant.createManyAndReturn === 'function'
      ? await tx.v1GameParticipant.createManyAndReturn({
          data: participantPayloads,
          select: { id: true, userId: true },
        })
      : await createSequentially(participantPayloads, (data) =>
          tx.v1GameParticipant.create({ data, select: { id: true, userId: true } }),
        );

    if (onIdentity) {
      for (const created of createdParticipants) {
        if (created.userId) await onIdentity(created.id, created.userId);
      }
    }
  }
  if (input.periodCount > 0) {
    await tx.v1GamePeriod.createMany({
      data: Array.from({ length: input.periodCount }, (_, index) => ({ gameId: game.id, number: index + 1 })),
    });
  }
  await tx.v1GameVisibilityPolicy.create({ data: { gameId: game.id, mode: input.visibilityMode } });
  return game;
}

async function createSequentially<TInput, TResult>(
  items: readonly TInput[],
  createOne: (data: TInput) => Promise<TResult>,
): Promise<TResult[]> {
  const created: TResult[] = [];
  for (const item of items) {
    created.push(await createOne(item));
  }
  return created;
}
