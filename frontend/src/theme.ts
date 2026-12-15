import { createTheme } from '@mui/material/styles';

export const theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: '#3978f6', dark: '#285ed2' },
    success: { main: '#27ae60' },
    background: { default: '#f5f7fb', paper: '#ffffff' },
    text: { primary: '#1d2433', secondary: '#717b8c' },
  },
  shape: { borderRadius: 12 },
  typography: {
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
    button: { textTransform: 'none', fontWeight: 700 },
  },
});
