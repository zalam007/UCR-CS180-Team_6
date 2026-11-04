import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Button, StyleSheet, Text, View } from 'react-native';
import {
  createPlayers,
  getWinner,
  isGameOver,
  loseLife,
  type Player,
} from './gamelogic';
import { prompts } from './prompts';

export default function App() {
  const [players, setPlayers] = useState<Player[]>(createPlayers());
  const [promptIndex, setPromptIndex] = useState(0);

  const gameOver = isGameOver(players);
  const winner = getWinner(players);
  const currentPrompt = Object.values(prompts)[promptIndex % Object.keys(prompts).length];

  const handleLoseLife = (playerId: 1 | 2) => {
    setPlayers((current) =>
      current.map((player) =>
        player.id === playerId ? loseLife(player) : player,
      ),
    );
  };

  const handleNextPrompt = () => {
    setPromptIndex((current) => current + 1);
  };

  const handleReset = () => {
    setPlayers(createPlayers());
    setPromptIndex(0);
  };

  return (
    <View style={styles.container}>
      <StatusBar style="auto" />

      <Text style={styles.title}>iHunt test screen</Text>

      <View style={styles.playerRow}>
        <Text style={styles.playerText}>{players[0].name}: {players[0].lives} lives</Text>
        <Button title="Player 1 loses a life" onPress={() => handleLoseLife(1)} disabled={gameOver} />
      </View>

      <View style={styles.playerRow}>
        <Text style={styles.playerText}>{players[1].name}: {players[1].lives} lives</Text>
        <Button title="Player 2 loses a life" onPress={() => handleLoseLife(2)} disabled={gameOver} />
      </View>

      <View style={styles.promptBox}>
        <Text style={styles.promptLabel}>Prompt</Text>
        <Text style={styles.promptText}>{currentPrompt}</Text>
        <Button title="Next prompt" onPress={handleNextPrompt} />
      </View>

      {gameOver ? (
        <View style={styles.statusBox}>
          <Text style={styles.statusText}>Game Over</Text>
          <Text style={styles.statusText}>
            {winner ? `${winner.name} wins!` : 'No winner yet'}
          </Text>
          <Button title="Reset game" onPress={handleReset} />
        </View>
      ) : (
        <Text style={styles.statusText}>Game is still running</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f5f5',
    padding: 24,
    justifyContent: 'center',
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    marginBottom: 20,
  },
  playerRow: {
    marginBottom: 16,
    gap: 8,
  },
  playerText: {
    fontSize: 18,
  },
  promptBox: {
    marginTop: 20,
    marginBottom: 20,
    padding: 16,
    backgroundColor: '#fff',
    borderRadius: 12,
  },
  promptLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#666',
    marginBottom: 8,
  },
  promptText: {
    fontSize: 18,
    marginBottom: 12,
  },
  statusBox: {
    marginTop: 10,
    padding: 16,
    backgroundColor: '#ffe8e8',
    borderRadius: 12,
  },
  statusText: {
    fontSize: 18,
    marginBottom: 8,
  },
});
