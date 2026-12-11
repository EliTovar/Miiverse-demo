import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';

@Component({
  standalone: true,
  template: `
    <iframe title="Editor de Mi Mii" [src]="frameUrl" sandbox="allow-scripts allow-same-origin allow-downloads"
            referrerpolicy="no-referrer"></iframe>
  `,
  styles: `
    :host { display: block; }
    iframe { display: block; width: 100%; height: max(480px, calc(100dvh - 115px)); border: 0; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MiiCreator {
  readonly frameUrl = inject(DomSanitizer).bypassSecurityTrustResourceUrl('mii-creator/index.html');
}
