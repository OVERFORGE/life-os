export const palette = {
  neutral: {
    950: '#0B0B0C', // Deep Void
    900: '#111113', // Smoked Obsidian (Primary Canvas)
    800: '#17171A', // Card Basalt
    700: '#1E1F24', // Elevated Basalt
    600: '#23242A', // Hairline Border
    500: '#32343D', // Interactive Border
    400: '#85827A', // Weathered Stone
    200: '#C5C2BA', // Champagne Grey
    100: '#D8D5CD', // Warm Body
    50: '#F7F5F0',  // Parchment (Primary Text)
  },
  alpha: {
    white5: 'rgba(247, 245, 240, 0.05)',
    white10: 'rgba(247, 245, 240, 0.10)',
    white20: 'rgba(247, 245, 240, 0.20)',
    black20: 'rgba(0, 0, 0, 0.20)',
    black50: 'rgba(0, 0, 0, 0.50)',
  },
  primary: {
    900: '#9E5F14', // Deep Amber
    700: '#E59B3C', // Warm Amber
    500: '#D98B2B', // Radiant Amber (Primary Brand)
    400: '#EAA13F', // Hover Amber
    300: '#F5E6C8', // Warm Champagne
    100: 'rgba(217, 139, 43, 0.12)',
  },
  status: {
    error: '#DE4343',
    warning: '#fbbf24',
    success: '#6B8E7B',
  },
  overlay: {
    modal: 'rgba(0, 0, 0, 0.6)',
  }
} as const;
