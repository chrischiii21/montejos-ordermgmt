import type { APIRoute } from 'astro';
import { dashboardSessionToken, isDashboardPassword } from '../../lib/family-link';

export const POST: APIRoute = async ({ request, cookies, redirect }) => {
  const data = await request.formData();
  const password = data.get('password')?.toString() ?? '';
  const token = dashboardSessionToken();

  if (token && isDashboardPassword(password)) {
    // The cookie holds a token derived from the password, never the password itself.
    cookies.set('dashboard_token', token, {
      httpOnly: true,
      secure: import.meta.env.PROD,
      sameSite: 'strict',
      path: '/',
      maxAge: 60 * 60 * 24 * 7 // 7 days
    });
    return redirect('/');
  }

  // Slow down password guessing.
  await new Promise((resolve) => setTimeout(resolve, 1000));
  return redirect('/login?error=1');
};
