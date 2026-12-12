import { HttpClient } from '@angular/common/http';
import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthStateService, Role } from '../../../../core/auth/auth-state.service';
import { API_CONFIG } from '../../../../core/config/api.config';


@Component({
  selector: 'app-login',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule, // 🔥 OBLIGATORIO para ngModel
    RouterLink,
  ],
  templateUrl: './login.html',
  styleUrl: '../auth-card.css',
})
export class LoginComponent {
  private http = inject(HttpClient);
  private auth = inject(AuthStateService);
  private router = inject(Router);


  email = '';
  password = '';
  error = '';

  login() {
    this.http
      .post<{ access_token: string }>(`${API_CONFIG.BASE_URL}/auth/login`, {
        email: this.email,
        password: this.password,
      })
      .subscribe({
        next: (res) => {
          const payload = JSON.parse(atob(res.access_token.split('.')[1]));
          const role = payload.role as Role;

          this.auth.login(res.access_token, role);

          this.router.navigate([role === 'admin' ? '/social/admin' : '']);
        },
        error: () => {
          this.error = 'Credenciales inválidas';
        },
      });
  }
}
