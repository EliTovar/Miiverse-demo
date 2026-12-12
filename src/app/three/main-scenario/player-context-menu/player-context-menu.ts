import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CommunityIcon } from '../../../social/components/shared/community-icon/community-icon';

export interface PlayerMenuData {
  playerId: string;
  username: string;
  x: number;
  y: number;
  status: 'loading' | 'ready' | 'error';
  hasDrawing?: boolean;
  category?: string | null;
}

@Component({
  selector: 'app-player-context-menu',
  standalone: true,
  imports: [RouterLink, CommunityIcon],
  templateUrl: './player-context-menu.html',
  styleUrl: './player-context-menu.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.left.px]': 'data().x',
    '[style.top.px]': 'data().y',
  },
})
export class PlayerContextMenu {
  readonly data = input.required<PlayerMenuData>();
  readonly closed = output<void>();
}
