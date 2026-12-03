import React from "react";
import { Text, View } from "react-native";
import { MAX_POWERUPS, powerupInfo, type Powerup } from "../domain/game/engine";
import { Button, Icon } from "./ui/components";
import { C, F } from "./ui/theme";

type IconName = React.ComponentProps<typeof Icon>["name"];

const powerupIcons: Record<Powerup, IconName> = {
  extraLife: "heart",
  extraTime: "clock",
  skipRound: "skip-forward",
  shield: "shield",
};

const PANEL = "#FFF1B8"; // Yellow background for the panel 

export function PowerupTray({
  inventory,
  active = [],
  unavailable,
  onUse,
  busy = null,
  error = "",
}: {
  inventory: Powerup[];
  active?: string[];
  unavailable: (powerup: Powerup) => string | null;
  onUse: (powerup: Powerup) => void;
  busy?: Powerup | null;
  error?: string;
}) {
  const slots = Array.from({ length: MAX_POWERUPS }, (_, i) => inventory[i]);
  return (
    <View
      accessibilityLabel={`Powerups, ${inventory.length} of ${MAX_POWERUPS} held`}
      style={{
        backgroundColor: PANEL,
        borderWidth: 2,
        borderColor: C.green,
        borderRadius: 20,
        padding: 14,
        gap: 12,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View
            style={{
              width: 30,
              height: 30,
              borderRadius: 15,
              backgroundColor: C.yellow,
              borderWidth: 1.5,
              borderColor: C.green,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="zap" size={16} />
          </View>
          <Text
            style={{
              fontFamily: F.bold,
              color: C.green,
              fontSize: 12,
              letterSpacing: 2,
            }}
          >
            POWERUPS
          </Text>
        </View>
        <Text style={{ fontFamily: F.bold, color: C.green, fontSize: 13 }}>
          {inventory.length}/{MAX_POWERUPS}
        </Text>
      </View>

      {active.length > 0 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {active.includes("shield") && (
            <ActiveBadge icon="shield" text="Shield active this round" />
          )}
          {active.includes("skipRound") && (
            <ActiveBadge icon="skip-forward" text="Sitting out this round" />
          )}
        </View>
      )}

      <View style={{ flexDirection: "row", gap: 10 }}>
        {slots.map((powerup, i) =>
          powerup ? (
            <View
              key={`${powerup}-${i}`}
              style={{
                flex: 1,
                backgroundColor: C.white,
                borderWidth: 2,
                borderColor: C.green,
                borderRadius: 16,
                padding: 10,
                gap: 8,
              }}
            >
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
              >
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 18,
                    backgroundColor: C.yellow,
                    borderWidth: 1.5,
                    borderColor: C.green,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name={powerupIcons[powerup]} size={18} />
                </View>
                <Text
                  numberOfLines={2}
                  style={{
                    flex: 1,
                    fontFamily: F.bold,
                    color: C.green,
                    fontSize: 14,
                  }}
                >
                  {powerupInfo[powerup].label}
                </Text>
              </View>
              <Text
                style={{
                  fontFamily: F.body,
                  color: C.muted,
                  fontSize: 11,
                  lineHeight: 16,
                }}
              >
                {powerupInfo[powerup].description}
              </Text>
              <PowerupUse
                powerup={powerup}
                reason={unavailable(powerup)}
                loading={busy === powerup}
                disabled={busy !== null}
                onUse={onUse}
              />
            </View>
          ) : (
            <View
              key={`empty-${i}`}
              style={{
                flex: 1,
                minHeight: 118,
                borderWidth: 2,
                borderStyle: "dashed",
                borderColor: "#C9B66A",
                borderRadius: 16,
                padding: 10,
                gap: 4,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="lock" size={18} />
              <Text
                style={{ fontFamily: F.bold, color: C.green, fontSize: 12 }}
              >
                Empty slot
              </Text>
              <Text
                style={{
                  fontFamily: F.body,
                  color: C.muted,
                  fontSize: 11,
                  textAlign: "center",
                }}
              >
                Win a round to earn one
              </Text>
            </View>
          ),
        )}
      </View>

      <Text
        style={{
          fontFamily: F.body,
          color: C.muted,
          fontSize: 11,
          lineHeight: 16,
        }}
      >
        Only the round winner earns a powerup: the first correct photo, or most
        votes in Photo Battle. You can hold up to {MAX_POWERUPS}.
      </Text>
      {!!error && (
        <Text style={{ fontFamily: F.body, color: C.error, fontSize: 12 }}>
          {error}
        </Text>
      )}
    </View>
  );
}

function PowerupUse({
  powerup,
  reason,
  loading,
  disabled,
  onUse,
}: {
  powerup: Powerup;
  reason: string | null;
  loading: boolean;
  disabled: boolean;
  onUse: (powerup: Powerup) => void;
}) {
  return (
    <View style={{ gap: 4 }}>
      <Button
        title="Use"
        icon="zap"
        secondary={!!reason}
        loading={loading}
        disabled={disabled || !!reason}
        onPress={() => onUse(powerup)}
      />
      {!!reason && (
        <Text
          style={{
            fontFamily: F.body,
            color: C.muted,
            fontSize: 10,
            textAlign: "center",
          }}
        >
          {reason}
        </Text>
      )}
    </View>
  );
}

function ActiveBadge({ icon, text }: { icon: IconName; text: string }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        backgroundColor: C.white,
        borderWidth: 1.5,
        borderColor: C.green,
        borderRadius: 999,
        paddingHorizontal: 12,
        paddingVertical: 6,
      }}
    >
      <Icon name={icon} size={14} />
      <Text style={{ fontFamily: F.bold, color: C.green, fontSize: 12 }}>
        {text}
      </Text>
    </View>
  );
}