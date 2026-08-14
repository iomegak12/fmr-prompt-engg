import { Routes } from '@angular/router';

import { authGuard, loginGuard } from './core/auth/auth.guard';

/**
 * Two routes (LLD 30.2).
 *
 * THE SECURITY DETAIL MODAL IS NOT A ROUTE. Routing it would unmount the grid,
 * and FR-17 requires dismissal to return the customer to exactly the row they
 * came from, with their scroll position and search term intact. Keeping it an
 * overlay satisfies FR-17 structurally — there is nothing to save and restore
 * because nothing is ever destroyed.
 */
export const routes: Routes = [
  {
    path: 'login',
    canActivate: [loginGuard],
    loadComponent: () =>
      import('./features/login/login-page.component').then((m) => m.LoginPageComponent),
  },
  {
    path: 'dashboard',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/dashboard/dashboard-page.component').then(
        (m) => m.DashboardPageComponent,
      ),
  },
  { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
  { path: '**', redirectTo: 'dashboard' },
];
