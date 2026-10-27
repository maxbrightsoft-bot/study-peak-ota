export const grey = {
  0: '#FFFFFF',
  50: "#FAFAFB",
  100: '#EAEAEA',
  200: '#E4E4E7',
  300: '#D4D4D8',
  400: '#A1A1AA',
  500: '#71717A',
  600: '#637381',
  700: '#47484C',
  800: '#212B36',
  900: '#171719',
};

export const bg = {
  100: "#F7F7F7"
}

export const sub = {
  50: '#F1FAFE',
  400: '#36BFEC',
}

export const green = {
  0: '#FFFFFF',
  100: '#F0FFF6',
  200: '#D2FFE4',
  300: '#89F0B2',
  500: '#3DC674',
  700: '#349056',
  900: '#18442A',
};

export const purple = {
  50: '#F4F3FF',
  100: '#DFD6EE',
  300: '#C0B5FD',
  400: '#A18BFA',
  500: '#835CF6',
  600: '#7036EC',
  700: '#391D66',
  900: '#1D0E33',
};

export const main = {
  50: purple[50],
  100: purple[100],
  300: purple[300],
  400: purple[400],
  500: purple[500],
  600: purple[600],
  700: purple[700],
  900: purple[900]
}

export const primary = {
  lighter: '#D0ECFE',
  light: '#73BAFB',
  main: '#1877F2',
  dark: '#0C44AE',
  darker: '#042174',
  contrastText: '#FFFFFF',
};

export const secondary = {
  lighter: '#EFD6FF',
  light: '#C684FF',
  main: '#8E33FF',
  dark: '#5119B7',
  darker: '#27097A',
  contrastText: '#FFFFFF',
};

export const info = {
  lighter: '#CAFDF5',
  light: '#61F3F3',
  main: '#00B8D9',
  dark: '#006C9C',
  darker: '#003768',
  contrastText: '#FFFFFF',
};

export const yellow = {
  900: '#FEAF06',
};

export const success = {
  lighter: '#C8FAD6',
  light: '#5BE49B',
  main: '#00A76F',
  dark: '#007867',
  darker: '#004B50',
  contrastText: '#FFFFFF',
};

export const warning = {
  lighter: '#FFF5CC',
  light: '#FFD666',
  main: yellow[900],
  dark: '#B76E00',
  darker: '#7A4100',
  contrastText: grey[800],
};

export const red = {
  100: '#FEF8F8',
  300: '#F9E1E1',
  500: '#F4CACA',
  900: '#EB4361',
};

export const error = {
  lighter: '#FFE9D5',
  light: '#FFAC82',
  main: red[900],
  dark: '#B71D18',
  darker: '#7A0916',
  contrastText: '#FFFFFF',
};

export const green_support = {
  100: '#F6FDF7',
  500: '#AEEAB3',
  900: '#2BBA84',
};

export const dark_purple = {
  900: '#6B0861',
};

export const dark_red = {
  900: '#800202',
};

export const confidence = {
  sure: {
    border: '#2563EB',
    bg: '#EFF6FF',
    bgActive: '#DBEAFE',
    text: '#2563EB',
    textActive: '#1D4ED8',
  },
  unsure: {
    border: '#F59E0B',
    bg: '#FFFBEB',
    bgActive: '#FEF3C7',
    text: '#F59E0B',
    textActive: '#D97706',
  },
  random: {
    border: '#EF4444',
    bg: '#FEF2F2',
    bgActive: '#FEE2E2',
    text: '#EF4444',
    textActive: '#DC2626',
  },
  table: {
    correctSure: {
      bg: '#DBEAFE',
      border: '#3B82F6',
      text: '#1E40AF',
    },
    correctUnsure: {
      bg: '#FEF3C7',
      border: '#F59E0B',
      text: '#92400E',
    },
    correctRandom: {
      bg: '#FDE68A',
      border: '#F59E0B',
      text: '#78350F',
    },
    wrongSure: {
      bg: '#FFD1D5',
      border: '#EF4444',
      text: '#991B1B',
    },
    wrongUnsure: {
      bg: '#EDE9FE',
      border: '#8B5CF6',
      text: '#5B21B6',
    },
    wrongRandom: {
      bg: '#F3F4F6',
      border: '#9CA3AF',
      text: '#374151',
    },
  },
};

export const common = {
  black: '#000000',
  white: '#FFFFFF',
};

export const anonymous = [
  '#4F46E5', // 1: Indigo
  '#059669', // 2: Emerald Green
  '#D97706', // 3: Amber Orange
  '#7C3AED', // 4: Violet Purple
  '#DB2777', // 5: Pink Rose
  '#0D9488', // 6: Teal
  '#EA580C', // 7: Coral Red
  '#0284C7', // 8: Sky Blue
  '#9333EA', // 9: Vibrant Purple
  '#16A34A', // 10: Bright Green
];

export const palette = {
  primary,
  secondary,
  info,
  success,
  warning,
  error,
  grey,
  main,
  sub,
  bg,
  common,
  confidence,
  red,
  yellow,
  green_support,
  purple,
  dark_purple,
  dark_red,
  anonymous,
};
