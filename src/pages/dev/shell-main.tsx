import { createRoot } from "react-dom/client";
import "../../index.css";
import { AppearanceProvider } from "../../context/AppearanceContext";
import ShellPage from "./ShellPage";

// Dev-only entry (dev-shell.html): the shell with a stub user, outside the real router and auth.
createRoot(document.getElementById("root")!).render(<AppearanceProvider><ShellPage /></AppearanceProvider>);
