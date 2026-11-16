import "./globals.css";
import "./presentation.css";
import "./chat.css";

export const metadata = {
  title: "Word Survival",
  description: "A live word game where shared answers take you out.",
};
export default function Layout({ children }) {
  return <html lang="en"><body>{children}</body></html>;
}
