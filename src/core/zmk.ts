/**
 * The few facts about ZMK that parsing needs. They are only used to *detect*
 * bindings that do not add up; boundaries always come from the `&` tokens.
 * Source: ZMK app/dts/behaviors and app/include/dt-bindings/zmk, commit
 * 603bc3c75759ae59ead26d7e772f91157833a2e8.
 */

const cells = (count: number, names: string): [string, number][] =>
  names.split(' ').map((name) => [name, count]);

export const BEHAVIOR_CELLS: ReadonlyMap<string, number> = new Map([
  ...cells(
    0,
    'bootloader caps_word gresc key_repeat none soft_off studio_unlock sys_reset trans ' +
      'macro_tap macro_press macro_release macro_pause_for_release ' +
      'macro_param_1to1 macro_param_1to2 macro_param_2to1 macro_param_2to2',
  ),
  ...cells(1, 'ext_power kp kt macro_tap_time macro_wait_time mkp mmv mo msc out sk sl to tog'),
  ...cells(2, 'bl bt lt mt rgb_ug'),
]);

export const SENSOR_BEHAVIOR_CELLS: ReadonlyMap<string, number> = new Map(
  cells(2, 'inc_dec_kp inc_dec_cp'),
);

/** Behaviors whose parameter macros (BT_CLR, RGB_TOG...) expand to two cells. */
export const MULTI_CELL_PARAM_BEHAVIORS: ReadonlySet<string> = new Set(['bl', 'bt', 'rgb_ug']);

/** Function-like macros from ZMK's headers that yield values, mapped to their cell count. */
export const VALUE_MACROS: ReadonlyMap<string, number> = new Map([
  ...cells(
    1,
    'LS LC LA LG RS RC RA RG APPLY_MODS SELECT_MODS STRIP_MODS ZMK_HID_USAGE ZMK_HID_USAGE_ID ' +
      'ZMK_HID_USAGE_PAGE MOVE MOVE_X MOVE_Y KT_ROW KT_COL RGB_COLOR_HSB_VAL',
  ),
  ...cells(2, 'RGB_COLOR_HSB'),
]);
