import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/context/AuthContext";
import { ToastProvider } from "@/context/ToastContext";
import { BASE_PATH } from "@/utils/config";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Driver Settlement",
  description: "Driver Settlement application",
  applicationName: "Driver Settlement",
  // Metadata URLs are not prefixed with basePath automatically.
  icons: {
    icon: [
      { url: `${BASE_PATH}/favicon.ico`, sizes: "16x16 32x32" },
      { url: `${BASE_PATH}/icons/icon-16x16.png`, sizes: "16x16", type: "image/png" },
      { url: `${BASE_PATH}/icons/icon-32x32.png`, sizes: "32x32", type: "image/png" },
      { url: `${BASE_PATH}/icons/icon-192x192.png`, sizes: "192x192", type: "image/png" },
      { url: `${BASE_PATH}/icons/icon-512x512.png`, sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: `${BASE_PATH}/icons/icon-192x192.png`, sizes: "192x192" }],
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body>
        <ToastProvider>
          <AuthProvider>{children}</AuthProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
