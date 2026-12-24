import { Check } from "lucide-react";
import type { GuessPhase, GuessView } from "@school/shared";

/**
 * Игра в записи урока (вместо доски): кто отгадывает и слова, уже открытые
 * классу. Неоткрытых здесь нет — сервер их в журнал не пишет.
 */
const PHASE: Record<GuessPhase, string> = {
  gathering: "Собираемся",
  intro: "Как играть",
  choosing: "Выбирают слова",
  turn: "Отгадывает",
  checking: "Отвечает",
  reveal: "Открыли слово",
  results: "Итоги",
};

export function GameRecordSheet({ game }: { game: GuessView }) {
  const current = game.players.find((p) => p.id === game.currentId);
  const running = ["turn", "checking", "reveal"].includes(game.phase);
  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 24, padding: 32, background: "#fff", color: "#101828", fontFamily: "'Manrope Variable', sans-serif", boxSizing: "border-box" }}>
      <div style={{ fontWeight: 800, fontSize: 24, color: "#1d4ed8" }}>Угадай!</div>
      <div style={{ fontWeight: 800, fontSize: 44, letterSpacing: "-.04em", textAlign: "center" }}>
        {PHASE[game.phase]}
        {running && current ? `: ${current.name}` : ""}
      </div>
      <div style={{ width: "min(640px, 100%)" }}>
        {game.players.map((p) => (
          <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 12, height: 46, borderTop: "1px solid #e4e8ee", fontSize: 22 }}>
            <b style={{ flex: 1 }}>{p.name}</b>
            <span style={{ color: p.word ? "#101828" : "#8792a5" }}>{p.word ?? (p.hidden ? "•••" : "")}</span>
            <span style={{ width: 24 }}>{p.solved ? <Check size={22} color="#16a34a" /> : null}</span>
            {game.settings.scores ? <b style={{ width: 36, textAlign: "right", color: "#1d4ed8" }}>{p.score}</b> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
