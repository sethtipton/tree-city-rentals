import { useState } from "react";
import { supabase } from "../lib/supabase";

const pendingKey = "tree-city-agent-consent";
export function AgentConnection({ session }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const url = new URL(location.href);
  const pending = url.searchParams.get("agent") === "connect"
    ? url.search
    : sessionStorage.getItem(pendingKey);
  const params = new URLSearchParams(pending);
  const manage = url.searchParams.get("agent") === "manage";
  const callback = params.get("redirect_uri") || "";
  const app = callback.startsWith("https://chatgpt.com/")
    ? "ChatGPT"
    : "your local agent";
  async function act() {
    setBusy(true);
    try {
      if (!session) {
        if (!manage) sessionStorage.setItem(pendingKey, pending);
        const { error } = await supabase.auth.signInWithOAuth({
          provider: "google",
          options: {
            redirectTo: manage
              ? location.origin + "/?agent=manage"
              : location.origin + "/",
          },
        });
        if (error) throw error;
      } else if (manage) {
        const { error } = await supabase.rpc("disconnect_tree_city_agents");
        if (error) throw error;
        setMessage(
          "All agent connections for your account have been disconnected.",
        );
      } else {
        const { data, error } = await supabase.functions.invoke(
          "tree-city-agent/consent",
          { body: Object.fromEntries(params) },
        );
        if (error) throw error;
        sessionStorage.removeItem(pendingKey);
        location.replace(data.redirect);
      }
    } catch {
      setMessage(
        "The request could not be completed. Reopen the connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  function cancel() {
    sessionStorage.removeItem(pendingKey);
    location.replace("/");
  }
  if (window.top !== window.self) {
    return <main>Open Tree City Rentals in its own tab to manage access.</main>;
  }
  return (
    <main className="app-boot-screen">
      <section>
        <h1>
          {manage
            ? "Manage agent access"
            : "Connect " + app + " to Tree City Rentals"}
        </h1>
        <p>
          {manage
            ? "Disconnect every agent linked to your Tree City account."
            : "Allow read-only access to the homes on your homepage and their units, tasks, and materials, including item notes."}
        </p>
        {session && <p>Signed in as {session.user.email}</p>}
        <button disabled={busy || session === undefined} onClick={act}>
          {!session
            ? "Sign in with Google"
            : manage
            ? "Disconnect all agents"
            : "Allow read access"}
        </button>{" "}
        <button onClick={cancel}>
          {manage ? "Back to Tree City" : "Cancel"}
        </button>
        <p role="status">{message}</p>
      </section>
    </main>
  );
}
