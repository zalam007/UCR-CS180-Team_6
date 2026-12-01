import { useLocalSearchParams } from "expo-router";
import { Screens } from "../presentation/screens";
export default function Screen() {
  const { page } = useLocalSearchParams<{ page: string }>();
  return <Screens screen={page} />;
}
