import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Learnly · AI Voice Tutor",
  description: "A real-time multilingual AI voice tutor for school students",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
