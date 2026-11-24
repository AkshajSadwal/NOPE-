import "./globals.css";
import "./presentation.css";
import "./chat.css";
import "./command-center.css";

export const metadata = {
  title: "Word Survival",
  description: "A live word game of private quests, tactical abilities, and an AI opponent.",
};
export default function Layout({ children }) {
  return <html lang="en"><body>{children}</body></html>;
}
