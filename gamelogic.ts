export type Player = {
    id: 1 | 2;
    name: string;
    lives: number;
};

export function createPlayers(): Player[] {
    return [
        { id: 1, name: "Player 1", lives: 3 },
        { id: 2, name: "Player 2", lives: 3 },
    ];
}

export function loseLife(player: Player): Player {
    return {
        ...player,
        lives: Math.max(0, player.lives - 1),
    };
}

export function isGameOver(players: Player[]): boolean {
    return players.some((player) => player.lives <= 0);
}

export function getWinner(players: Player[]): Player | null {
    const alivePlayers = players.filter((player) => player.lives > 0);

    if (alivePlayers.length === 1) {
        return alivePlayers[0];
    }

    return null;
}



