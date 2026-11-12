import { definePreset } from '@primeuix/themes';
import Aura from '@primeuix/themes/aura';

/**
 * Aura with the approved workspace language (design/erp-workspace, design/workspace-tokens.json):
 * sky action color at 700 (#0369a1) for AA contrast, 10px controls, 16px surfaces and a 3px focus ring.
 */
export const WorkspacePreset = definePreset(Aura, {
  primitive: {
    borderRadius: { none: '0', xs: '4px', sm: '6px', md: '10px', lg: '16px', xl: '16px' },
  },
  semantic: {
    primary: {
      50: '{sky.50}', 100: '{sky.100}', 200: '{sky.200}', 300: '{sky.300}', 400: '{sky.400}',
      500: '{sky.500}', 600: '{sky.600}', 700: '{sky.700}', 800: '{sky.800}', 900: '{sky.900}', 950: '{sky.950}',
    },
    focusRing: { width: '3px', style: 'solid', color: '{sky.800}', offset: '3px', shadow: 'none' },
    colorScheme: {
      light: {
        primary: { color: '{primary.700}', contrastColor: '#ffffff', hoverColor: '{primary.800}', activeColor: '{primary.900}' },
        highlight: { background: '{primary.50}', focusBackground: '{primary.100}', color: '{primary.800}', focusColor: '{primary.900}' },
      },
    },
  },
});
