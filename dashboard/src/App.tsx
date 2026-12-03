import { useEffect, useState } from "react";

type Health = { ok: boolean; db: boolean } | { error: string };

export function App() {
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((res) => res.json() as Promise<Health>)
      .then(setHealth)
      .catch((err: unknown) => setHealth({ error: String(err) }));
  }, []);

  return (
    <main>
      <h1>Shadow Market</h1>
      <p>Your next customers are AI agents. Find your price for them before they arrive.</p>
      <p className="status">
        API:{" "}
        {health === null
          ? "checking"
          : "error" in health
            ? health.error
            : health.db
              ? "up, D1 connected"
              : "up, D1 down"}
      </p>
    </main>
  );
}
