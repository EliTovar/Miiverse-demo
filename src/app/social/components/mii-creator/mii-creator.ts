import { ChangeDetectionStrategy, Component, ElementRef, HostListener, inject, ViewChild } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DomSanitizer } from '@angular/platform-browser';
import { firstValueFrom, timeout } from 'rxjs';
import { AuthStateService } from '../../../core/auth/auth-state.service';
import { API_CONFIG } from '../../../core/config/api.config';

@Component({
  standalone: true,
  template: `
    <iframe #editor title="Editor de Mi Mii" [src]="frameUrl" sandbox="allow-scripts allow-same-origin allow-downloads"
            referrerpolicy="no-referrer"></iframe>
  `,
  styles: `
    :host { display: block; }
    iframe { display: block; width: 100%; height: max(480px, calc(100dvh - 115px)); border: 0; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MiiCreator {
  @ViewChild('editor', { static: true }) private editor!: ElementRef<HTMLIFrameElement>;
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthStateService);
  private readonly session = this.auth.getToken();
  private readonly endpoint = `${API_CONFIG.BASE_URL}/users/me/mii`;
  readonly frameUrl = inject(DomSanitizer).bypassSecurityTrustResourceUrl('mii-creator/index.html');

  @HostListener('window:message', ['$event'])
  async handleAccountMii(event: MessageEvent) {
    const editorWindow = this.editor.nativeElement.contentWindow;
    if (event.source !== editorWindow || event.origin !== location.origin) return;

    const { type, id, mii } = event.data ?? {};
    if ((type !== 'miiverse:load-account-mii' && type !== 'miiverse:save-account-mii') || !Number.isSafeInteger(id)) return;

    const reply = (data: object) => editorWindow?.postMessage({ type: 'miiverse:account-mii', id, ...data }, event.origin);
    if (!this.session || this.auth.getToken() !== this.session) {
      reply({ error: 'Vuelve a iniciar sesión para abrir Mi Mii.' });
      return;
    }

    try {
      const request = type === 'miiverse:load-account-mii'
        ? this.http.get<{ mii: unknown }>(this.endpoint)
        : this.http.put<{ mii: unknown }>(this.endpoint, mii);
      const response = await firstValueFrom(request.pipe(timeout(8000)));
      if (this.auth.getToken() === this.session) {
        if (type === 'miiverse:save-account-mii') this.auth.refreshMiiPortrait();
        reply(response);
      }
      else reply({ error: 'La sesión cambió. Vuelve a abrir Mi Mii.' });
    } catch (error) {
      const expired = error instanceof HttpErrorResponse && error.status === 401;
      reply({ error: expired ? 'Tu sesión venció. Vuelve a iniciar sesión.' : 'No se pudo conectar con tu cuenta. Inténtalo de nuevo.' });
    }
  }
}
