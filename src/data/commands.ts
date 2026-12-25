import type { ParamKind } from '../core';

export interface Command {
  readonly code: string;
  readonly name: string;
  readonly short: string;
  /** Extra value: a number in a range, or a color written as `code(h,s,b)`. */
  readonly value?: { readonly label: string; readonly min: number; readonly max: number } | 'hsb';
}

const command = (code: string, name: string, short: string, value?: Command['value']): Command => ({
  code,
  name,
  short,
  ...(value && { value }),
});

export const COMMANDS: Partial<Record<ParamKind, readonly Command[]>> = {
  bluetooth: [
    command('BT_SEL', 'Select profile', 'BT', { label: 'Profile', min: 0, max: 9 }),
    command('BT_NXT', 'Next profile', 'BT next'),
    command('BT_PRV', 'Previous profile', 'BT prev'),
    command('BT_CLR', 'Clear current profile', 'BT clear'),
    command('BT_CLR_ALL', 'Clear all profiles', 'BT clear all'),
    command('BT_DISC', 'Disconnect profile', 'BT disc', { label: 'Profile', min: 0, max: 9 }),
  ],
  underglow: [
    command('RGB_TOG', 'Toggle', 'RGB toggle'),
    command('RGB_ON', 'On', 'RGB on'),
    command('RGB_OFF', 'Off', 'RGB off'),
    command('RGB_HUI', 'Hue up', 'Hue +'),
    command('RGB_HUD', 'Hue down', 'Hue -'),
    command('RGB_SAI', 'Saturation up', 'Sat +'),
    command('RGB_SAD', 'Saturation down', 'Sat -'),
    command('RGB_BRI', 'Brightness up', 'RGB +'),
    command('RGB_BRD', 'Brightness down', 'RGB -'),
    command('RGB_SPI', 'Speed up', 'Speed +'),
    command('RGB_SPD', 'Speed down', 'Speed -'),
    command('RGB_EFF', 'Next effect', 'Effect +'),
    command('RGB_EFR', 'Previous effect', 'Effect -'),
    command('RGB_EFS_CMD', 'Select effect', 'Effect', { label: 'Effect', min: 0, max: 255 }),
    command('RGB_COLOR_HSB', 'Set color', 'Color', 'hsb'),
  ],
  backlight: [
    command('BL_TOG', 'Toggle', 'Light toggle'),
    command('BL_ON', 'On', 'Light on'),
    command('BL_OFF', 'Off', 'Light off'),
    command('BL_INC', 'Brightness up', 'Light +'),
    command('BL_DEC', 'Brightness down', 'Light -'),
    command('BL_CYCLE', 'Cycle brightness', 'Light cycle'),
    command('BL_SET', 'Set brightness', 'Light', { label: 'Percent', min: 0, max: 100 }),
  ],
  output: [
    command('OUT_TOG', 'Toggle USB and Bluetooth', 'Out toggle'),
    command('OUT_USB', 'Prefer USB', 'Out USB'),
    command('OUT_BLE', 'Prefer Bluetooth', 'Out BLE'),
    command('OUT_NONE', 'No output', 'Out none'),
  ],
  power: [
    command('EP_TOG', 'Toggle', 'Power toggle'),
    command('EP_ON', 'On', 'Power on'),
    command('EP_OFF', 'Off', 'Power off'),
  ],
  'mouse-button': [
    command('LCLK', 'Left click', 'Left click'),
    command('RCLK', 'Right click', 'Right click'),
    command('MCLK', 'Middle click', 'Middle click'),
    command('MB4', 'Back (button 4)', 'Mouse 4'),
    command('MB5', 'Forward (button 5)', 'Mouse 5'),
  ],
  'mouse-move': [
    command('MOVE_UP', 'Up', 'Mouse ↑'),
    command('MOVE_DOWN', 'Down', 'Mouse ↓'),
    command('MOVE_LEFT', 'Left', 'Mouse ←'),
    command('MOVE_RIGHT', 'Right', 'Mouse →'),
  ],
  'mouse-scroll': [
    command('SCRL_UP', 'Up', 'Scroll ↑'),
    command('SCRL_DOWN', 'Down', 'Scroll ↓'),
    command('SCRL_LEFT', 'Left', 'Scroll ←'),
    command('SCRL_RIGHT', 'Right', 'Scroll →'),
  ],
};
/** Other names ZMK defines for the same thing. */
export const COMMAND_ALIASES: Readonly<Record<string, string>> = {
  MB1: 'LCLK',
  MB2: 'RCLK',
  MB3: 'MCLK',
  RGB_COLOR_HSV: 'RGB_COLOR_HSB',
};
