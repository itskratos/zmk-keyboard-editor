import { expect, type Page } from '@playwright/test';

/** A 3x2 keymap with two layers, small enough to compare as a whole. */
export const KEYMAP = `#include <behaviors.dtsi>
#include <dt-bindings/zmk/keys.h>

/ {
    keymap {
        compatible = "zmk,keymap";
        base { // stays
            bindings = <
&kp A   &kp B  &mt LSHFT C
&mo 1   &trans &none
            >;
        };
        upper {
            bindings = <
&trans  &trans &kp D
&trans  &none  &kp E
            >;
        };
    };
};
`;

export async function paste(page: Page, text = KEYMAP): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: /^Paste a keymap/ }).click();
  await page.getByLabel('Keymap source').fill(text);
  await page.getByRole('button', { name: 'Load keymap' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

export const key = (page: Page, position: number) => page.getByRole('button', { name: new RegExp(`^Key ${position}: `) });

/** The file as it would be written. */
export async function generated(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Generate files' }).click();
  const dialog = page.getByRole('dialog', { name: 'Generated files' });
  await dialog.getByRole('button', { name: 'Full file' }).click();
  const text = await dialog.locator('pre').textContent();
  await dialog.getByRole('button', { name: 'Close' }).click();
  return text!;
}
