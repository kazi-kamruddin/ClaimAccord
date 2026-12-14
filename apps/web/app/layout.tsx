import type { Metadata } from "next";
import { Kanit } from "next/font/google";
import Script from "next/script";
import "./globals.css";

const kanit = Kanit({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  display: "swap",
  variable: "--font-kanit",
});

export const metadata: Metadata = {
  title: "Block-Insure",
  description: "Consortium health insurance coordination, claims verification, and settlement platform.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const initializeTheme = `(function(){try{if(localStorage.getItem("block-insure-theme")!=="light")return;var d=document.documentElement;d.classList.remove("dark");d.classList.add("light");d.setAttribute("data-theme","light");d.style.colorScheme="light";}catch{}})();`;
  return (
    <html
      lang="en"
      className={`dark ${kanit.variable}`}
      data-theme="dark"
      style={{ colorScheme: "dark" }}
      suppressHydrationWarning
    >
      <head>
        <meta name="theme-color" content="#040805" />
        <script dangerouslySetInnerHTML={{ __html: initializeTheme }} />
      </head>
      <body>
        {children}
        {/* A streamed workspace 404 can hydrate the layout without its executable head. */}
        <Script id="block-insure-theme-after-stream" strategy="afterInteractive" dangerouslySetInnerHTML={{ __html: initializeTheme }} />
      </body>
    </html>
  );
}
