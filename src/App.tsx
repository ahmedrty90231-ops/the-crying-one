import { useCallback, useState } from "react";
import { createItems } from "./game/engine";
import type { Session } from "./game/net";
import { loadProfile, loadSettings, saveSettings } from "./game/settings";
import type { MatchConfig, Settings } from "./game/types";
import GameView from "./ui/GameView";
import Menu from "./ui/Menu";

interface Match {
  config: MatchConfig;
  session: Session | null;
  key: number;
}

export default function App() {
  const [settings, setSettings] = useState(loadSettings);
  const [profile, setProfile] = useState(loadProfile);
  const [match, setMatch] = useState<Match | null>(null);
  const [notice, setNotice] = useState("");

  const changeSettings = useCallback((s: Settings) => {
    setSettings(s);
    saveSettings(s);
  }, []);

  return (
    <main className="h-dvh w-screen overflow-hidden bg-black text-stone-200">
      {match ? (
        <GameView
          key={match.key}
          config={match.config}
          session={match.session}
          settings={settings}
          onSettings={changeSettings}
          onExit={(reason) => {
            match.session?.destroy();
            setNotice(reason ?? "");
            setMatch(null);
          }}
          onRestart={() => setMatch({ config: { ...match.config, items: createItems() }, session: null, key: match.key + 1 })}
        />
      ) : (
        <Menu
          settings={settings}
          onSettings={changeSettings}
          profile={profile}
          onProfile={setProfile}
          notice={notice}
          onPlay={(config, session) => setMatch({ config, session, key: Date.now() })}
        />
      )}
    </main>
  );
}
