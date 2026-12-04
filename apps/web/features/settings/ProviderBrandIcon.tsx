"use client";

import React from "react";
import {
  Activity,
  Car,
  Globe,
  HardDrive,
  HeartPulse,
  Home,
  Lightbulb,
  Plug,
  Utensils,
} from "lucide-react";

interface ProviderBrandIconProps {
  providerId: string;
  iconName?: string;
  size?: number;
}

export function ProviderBrandIcon({
  providerId,
  size = 20,
}: ProviderBrandIconProps) {
  switch (providerId) {
    case "google_calendar":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="3.5" fill="#FFFFFF" />
          <path d="M3 6.5A3.5 3.5 0 0 1 6.5 3h11A3.5 3.5 0 0 1 21 6.5V8H3V6.5Z" fill="#4285F4" />
          <path d="M16 21h1.5A3.5 3.5 0 0 0 21 17.5V16l-5 5Z" fill="#EA4335" />
          <path d="M3 16v1.5A3.5 3.5 0 0 0 6.5 21H8v-5H3Z" fill="#FBBC04" />
          <path d="M8 21h8v-5H8v5Z" fill="#34A853" />
          <text
            x="12"
            y="14.6"
            textAnchor="middle"
            fontSize="7.8"
            fontWeight="700"
            fontFamily="system-ui, sans-serif"
            fill="#1967D2"
          >
            31
          </text>
        </svg>
      );

    case "gmail":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M3 7.5V17a2 2 0 0 0 2 2h2v-6.5L3 9.5V7.5Z" fill="#4285F4" />
          <path d="M21 7.5V17a2 2 0 0 1-2 2h-2v-6.5l4-3V7.5Z" fill="#34A853" />
          <path d="M17 12.5V19h2a2 2 0 0 0 2-2V7.5l-4 5Z" fill="#34A853" />
          <path d="M3 7.2A2.2 2.2 0 0 1 6.5 5.4L12 9.6l5.5-4.2A2.2 2.2 0 0 1 21 7.2v2.3l-9 6.8-9-6.8V7.2Z" fill="#EA4335" />
          <path d="M17 6.8 21 9.5V7.2a2.2 2.2 0 0 0-3.5-1.8L17 5.8v1Z" fill="#FBBC04" />
          <path d="M3 9.5 7 6.8v-1l-.5-.4A2.2 2.2 0 0 0 3 7.2v2.3Z" fill="#C5221F" />
        </svg>
      );

    case "google_tasks":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" fill="#4285F4" />
          <path
            d="M8.2 12.3 10.8 14.9 16.2 9.4"
            stroke="#FFFFFF"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "google_drive":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M8.5 3.5h7l6 10.4-3.5 6.1-6-10.4-3.5-6.1Z" fill="#FBBC04" />
          <path d="M8.5 3.5 2.5 13.9 6 20l6-10.4-3.5-6.1Z" fill="#34A853" />
          <path d="M6 20h12l3.5-6.1H9.5L6 20Z" fill="#4285F4" />
        </svg>
      );

    case "google_docs":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M6 2.5h8l5 5v14a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 21.5v-17.5A1.5 1.5 0 0 1 6.5 2.5H6Z" fill="#4285F4" />
          <path d="M14 2.5v5h5l-5-5Z" fill="#A1C2FA" />
          <rect x="8" y="11" width="8" height="1.6" rx="0.8" fill="#FFFFFF" />
          <rect x="8" y="14.2" width="8" height="1.6" rx="0.8" fill="#FFFFFF" />
          <rect x="8" y="17.4" width="5.5" height="1.6" rx="0.8" fill="#FFFFFF" />
        </svg>
      );

    case "google_contacts":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" fill="#1A73E8" />
          <circle cx="12" cy="9.2" r="3" fill="#FFFFFF" />
          <path
            d="M6.8 17.4c.9-2.4 2.9-3.6 5.2-3.6s4.3 1.2 5.2 3.6"
            fill="#FFFFFF"
          />
        </svg>
      );

    case "google_fit":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 20.5 4.6 13.2a4.6 4.6 0 0 1 6.5-6.5L12 7.6l.9-.9a4.6 4.6 0 0 1 6.5 6.5L12 20.5Z"
            fill="#EA4335"
          />
          <path
            d="M12 20.5 19.4 13.2a4.6 4.6 0 0 0 0-6.5l-7.4 7.4v6.4Z"
            fill="#4285F4"
          />
          <path
            d="M12 7.6 8.8 10.8 12 14l3.2-3.2L12 7.6Z"
            fill="#34A853"
          />
        </svg>
      );

    case "spotify":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" fill="#1ED760" />
          <path
            d="M7.5 9.6c3.2-1 6.9-.7 9.6.9"
            stroke="#111113"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <path
            d="M8.3 12.6c2.6-.7 5.5-.5 7.7.8"
            stroke="#111113"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <path
            d="M9.1 15.4c2-.5 4.2-.3 5.9.7"
            stroke="#111113"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );

    case "github":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M12 2.5C6.75 2.5 2.5 6.76 2.5 12.02c0 4.21 2.72 7.77 6.5 9.03.48.09.65-.21.65-.46 0-.23-.01-.98-.01-1.78-2.64.57-3.2-1.12-3.2-1.12-.43-1.1-1.06-1.39-1.06-1.39-.87-.59.07-.58.07-.58.96.07 1.46.99 1.46.99.85 1.46 2.24 1.04 2.78.79.09-.62.33-1.04.61-1.28-2.11-.24-4.33-1.06-4.33-4.7 0-1.04.37-1.89.98-2.55-.1-.24-.43-1.21.09-2.52 0 0 .8-.26 2.62.97a9.1 9.1 0 0 1 4.76 0c1.82-1.23 2.61-.97 2.61-.97.52 1.31.19 2.28.1 2.52.61.66.98 1.51.98 2.55 0 3.65-2.22 4.46-4.34 4.69.34.3.65.88.65 1.77 0 1.28-.01 2.31-.01 2.62 0 .25.17.55.66.46 3.77-1.26 6.49-4.82 6.49-9.03C21.5 6.76 17.25 2.5 12 2.5Z"
            fill="#F7F5F0"
          />
        </svg>
      );

    case "notion":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3.5" y="3.5" width="17" height="17" rx="3" fill="#F7F5F0" />
          <path
            d="M8.2 17V7.4h1.9l4.2 6.2V7.4h1.8V17h-1.8l-4.3-6.3V17H8.2Z"
            fill="#111113"
          />
        </svg>
      );

    case "slack":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M7.5 14a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm1.5 0a1.5 1.5 0 0 1 3 0v3.8a1.5 1.5 0 0 1-3 0V14Z" fill="#E01E5A" />
          <path d="M10 7.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm0 1.5a1.5 1.5 0 0 1 0 3H6.2a1.5 1.5 0 0 1 0-3H10Z" fill="#36C5F0" />
          <path d="M16.5 10a1.5 1.5 0 1 1 3 0 1.5 1.5 0 0 1-3 0Zm-1.5 0a1.5 1.5 0 0 1-3 0V6.2a1.5 1.5 0 0 1 3 0V10Z" fill="#2EB67D" />
          <path d="M14 16.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Zm0-1.5a1.5 1.5 0 0 1 0-3h3.8a1.5 1.5 0 0 1 0 3H14Z" fill="#ECB22E" />
        </svg>
      );

    case "linear":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9" fill="#5E6AD2" />
          <path
            d="M6.2 13.8 10.2 17.8M5.8 10.6 13.4 18.2M8.1 7.6 16.4 15.9"
            stroke="#FFFFFF"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      );

    case "obsidian_vault":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12.6 2.8 6.4 7.3 4.8 14.5l5.4 6.7 6.9-1.9 2.1-8.2-6.6-8.3Z"
            fill="#7C3AED"
          />
          <path d="M12.6 2.8 9.9 12.6l.3 8.6 6.9-1.9 2.1-8.2-6.6-8.3Z" fill="#A78BFA" opacity="0.7" />
        </svg>
      );

    case "home_assistant":
      return <Home size={size - 2} className="text-[#41BDF5]" />;
    case "philips_hue":
      return <Lightbulb size={size - 2} className="text-[#FBBF24]" />;
    case "apple_health_bridge":
      return <HeartPulse size={size - 2} className="text-[#FB7185]" />;
    case "health_connect_bridge":
      return <Activity size={size - 2} className="text-[#34D399]" />;
    case "filesystem_desktop":
      return <HardDrive size={size - 2} className="text-[#A3A098]" />;
    case "brave_search":
      return <Globe size={size - 2} className="text-[#F97316]" />;
    case "uber_mobility":
    case "ola_mobility":
    case "rapido_mobility":
      return <Car size={size - 2} className="text-[#E29D52]" />;
    case "zomato_eats":
      return <Utensils size={size - 2} className="text-[#EF4444]" />;
    default:
      return <Plug size={size - 2} className="text-[#A3A098]" />;
  }
}
