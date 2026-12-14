import { expect, test } from '@playwright/test';

test('recupera a senha fora da conta e aceita a nova senha após o retorno', async ({ page }) => {
  await page.route('**/vendor/supabase.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.supabase = { createClient: () => ({
        auth: {
          getSession: async () => ({ data: { session: null } }),
          onAuthStateChange: (listener) => { window.authEvent = listener; },
          resetPasswordForEmail: async (email, options) => { window.resetRequest = { email, ...options }; return {}; },
          updateUser: async ({ password }) => { window.updateCalled = password.length >= 6; return {}; },
        },
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
      }) };`,
    }),
  );
  await page.goto('/?tab=configuracoes');
  await page.getByRole('button', { name: 'Esqueci minha senha' }).click();
  const request = page.getByRole('dialog', { name: 'Recuperar senha' });
  await request.getByRole('textbox').fill('teste@example.com');
  await request.getByRole('button', { name: 'OK' }).click();
  await expect
    .poll(() => page.evaluate(() => window.resetRequest))
    .toEqual({
      email: 'teste@example.com',
      redirectTo: new URL('/', page.url()).href,
    });
  await page.evaluate(() =>
    window.authEvent('PASSWORD_RECOVERY', { user: { id: 'fake', email: 'teste@example.com' } }),
  );
  const recovery = page.getByRole('dialog', { name: 'Definir nova senha' });
  await recovery.getByLabel('Nova senha', { exact: false }).fill('senha-ficticia');
  await recovery.getByRole('button', { name: 'Salvar nova senha' }).click();
  await expect(recovery).toHaveCount(0);
  await expect(page.getByText('Senha da nuvem atualizada.')).toBeVisible();
  expect(await page.evaluate(() => window.updateCalled)).toBe(true);
});
