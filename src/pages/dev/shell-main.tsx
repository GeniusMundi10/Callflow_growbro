import { createRoot } from "react-dom/client";
import "../../index.css";
import { AppearanceProvider } from "../../context/AppearanceContext";
import ShellPage from "./ShellPage";

// Stub the storage sign call so the player can open without a backend.
const realFetch = window.fetch.bind(window);
window.fetch = (input, init) => String(input instanceof Request ? input.url : input).includes("/object/sign/") ? Promise.resolve(new Response(JSON.stringify([{ signedURL: "/object/sign/x?token=1" }]), { headers: { "content-type": "application/json" } })) : realFetch(input, init);

// Dev-only entry (dev-shell.html): the shell with a stub user, outside the real router and auth.
createRoot(document.getElementById("root")!).render(<AppearanceProvider><ShellPage /></AppearanceProvider>);
