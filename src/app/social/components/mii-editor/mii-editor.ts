import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, NgZone, OnDestroy, AfterViewInit, ViewChild, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ADJUSTABLE, AdjustablePart, BASE_MIIS, MiiAppearance, MiiColors, Slider, adjustment } from '../../../three/online/loaders/mii-appearance';
import { loadSavedAppearance, parseAppearance } from '../../../three/online/loaders/mii-appearance-storage';
import { API_CONFIG } from '../../../core/config/api.config';
import { facePartThumbnail } from '../../../three/online/loaders/mii-face';
import { CATEGORIES, Category, OptionGroup, PartField, SLIDER_LABELS } from './mii-editor-config';
import { MiiPreview } from './mii-preview';

const THUMBS_PATH = 'models/mii-parts/thumbs';
type EditorSection = 'parts' | 'color' | 'adjust';

/**
 * Página "Mi Mii" (estilo editor de Mii de Switch):
 * 1. Si aún no tienes Mii, eliges con cuál empezar.
 * 2. Eliges una categoría (Cara, Peinado, Ojos…) y cambias piezas y colores.
 * 3. "Guardar Mii" lo guarda en tu cuenta; los demás jugadores lo ven al
 *    entrar al Mundo 3D. Un Mii hecho antes en este navegador se muestra
 *    hasta que lo guardes en la cuenta.
 */
@Component({
  selector: 'app-mii-editor',
  standalone: true,
  templateUrl: './mii-editor.html',
  styleUrl: './mii-editor.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MiiEditor implements AfterViewInit, OnDestroy {
  private zone = inject(NgZone);
  private http = inject(HttpClient);
  private destroyRef = inject(DestroyRef);
  private readonly endpoint = `${API_CONFIG.BASE_URL}/users/me/appearance`;
  private preview?: MiiPreview;
  private savedAppearance = loadSavedAppearance();

  @ViewChild('previewHost', { static: true }) previewHost!: ElementRef<HTMLDivElement>;

  readonly categories = CATEGORIES;
  readonly sliderLabels = SLIDER_LABELS;
  readonly slidersOf = (part: AdjustablePart): readonly Slider[] => ADJUSTABLE[part];
  readonly baseMiis = ['Masculino', 'Femenino'].map((label, index) => ({
    label,
    image: `${THUMBS_PATH}/base/${index}.webp`,
  }));

  /** Sin Mii guardado se empieza eligiendo un Mii base. */
  choosingBase = signal(this.savedAppearance === null);
  appearance = signal<MiiAppearance>(this.savedAppearance ?? BASE_MIIS[0]);
  activeId = signal(CATEGORIES[0].id);
  active = computed(() => CATEGORIES.find((c) => c.id === this.activeId())!);
  editingCategory = signal(false);
  section = signal<EditorSection>('parts');
  sections = computed(() => this.sectionsFor(this.active()));
  saved = signal(this.savedAppearance !== null);
  /** Vista previa en 3D (gira un poco) o en 2D (de frente y quieta, como una foto). */
  is3d = signal(true);
  rotation = signal(0);
  loadError = signal(false);
  saving = signal(false);
  /** Miniaturas de ojos, cejas, bocas y bigotes (se dibujan con el color actual). */
  private faceThumbs = signal<Record<string, string>>({}); // "eyes/004" → data URL
  private faceThumbColors = new Map<string, string>(); // con qué color se dibujó cada una

  ngAfterViewInit(): void {
    // El render 3D va fuera de Angular para no lanzar detección de cambios en cada frame.
    this.zone.runOutsideAngular(() => {
      this.preview = new MiiPreview(this.previewHost.nativeElement);
    });
    if (!this.choosingBase()) this.refreshPreview();
    this.loadAccountAppearance();
  }

  /**
   * Trae el Mii guardado en la cuenta. Mientras llega se muestra el que haya
   * en el navegador (versión anterior, solo local). Si la cuenta aún no tiene Mii pero el navegador sí (versión
   * anterior), se deja "Guardar Mii" activo para subirlo.
   */
  private loadAccountAppearance() {
    const initial = this.appearance();
    this.http.get<{ appearance: unknown }>(this.endpoint)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ appearance }) => {
          if (this.appearance() !== initial) return; // el usuario ya empezó a editar
          const account = parseAppearance(appearance);
          if (!account) {
            if (this.savedAppearance) this.saved.set(false);
            return;
          }
          this.savedAppearance = account;
          this.choosingBase.set(false);
          this.appearance.set(account);
          this.saved.set(true);
          this.refreshPreview();
        },
        error: () => this.loadError.set(true),
      });
  }

  ngOnDestroy(): void {
    this.preview?.dispose();
  }

  startWith(index: number) {
    this.choosingBase.set(false);
    this.update(BASE_MIIS[index]);
    this.showCategories();
  }

  openCategory(category: Category) {
    this.activeId.set(category.id);
    this.section.set(this.sectionsFor(category)[0].id);
    this.editingCategory.set(true);
    this.preview?.focus(category.view);
    if (this.section() === 'parts') this.loadFaceThumbs();
  }

  showCategories() {
    this.editingCategory.set(false);
    this.preview?.focus('body');
  }

  openSection(section: EditorSection) {
    this.section.set(section);
    if (section === 'parts') this.loadFaceThumbs();
  }

  private sectionsFor(category: Category): { id: EditorSection; label: string }[] {
    const sections: { id: EditorSection; label: string }[] = [];
    if (category.groups.length || category.extra === 'hairFlip') sections.push({ id: 'parts', label: 'Piezas' });
    if (category.colors.length) sections.push({ id: 'color', label: 'Color' });
    if (category.adjust?.length || category.extra === 'body') sections.push({ id: 'adjust', label: 'Ajustes' });
    return sections;
  }

  thumb(group: OptionGroup, id: string): string {
    const source = group.thumbs;
    if (source.kind === 'model') return `${THUMBS_PATH}/${source.folder}/${id}.webp`;
    return this.faceThumbs()[`${source.type}/${id}`] ?? '';
  }

  isSelected(field: PartField, id: string | null): boolean {
    return this.appearance()[field] === id;
  }

  choose(field: PartField, id: string | null) {
    this.update({ ...this.appearance(), [field]: id });
  }

  setColor(field: keyof MiiColors, color: string) {
    this.update({ ...this.appearance(), colors: { ...this.appearance().colors, [field]: color } });
  }

  setBody(field: 'height' | 'weight', event: Event) {
    this.update({ ...this.appearance(), [field]: Number((event.target as HTMLInputElement).value) });
  }

  toggleView() {
    this.is3d.update((value) => !value);
    this.preview?.setMode(this.is3d() ? '3d' : '2d');
  }

  rotate(degrees: number) {
    this.rotation.set(degrees);
    this.preview?.setRotation(degrees);
  }

  adjustValue(part: AdjustablePart, slider: Slider): number {
    return adjustment(this.appearance(), part, slider);
  }

  setAdjust(part: AdjustablePart, slider: Slider, event: Event) {
    const value = Number((event.target as HTMLInputElement).value);
    const current = this.appearance();
    this.update({ ...current, adjust: { ...current.adjust, [part]: { ...current.adjust[part], [slider]: value } } });
  }

  /** Vuelve los controles de esa parte a su posición original. */
  resetAdjust(part: AdjustablePart) {
    const { [part]: _removed, ...rest } = this.appearance().adjust;
    this.update({ ...this.appearance(), adjust: rest });
  }

  toggleHairFlip() {
    this.update({ ...this.appearance(), hairFlip: !this.appearance().hairFlip });
  }

  toggleMole() {
    this.update({ ...this.appearance(), mole: !this.appearance().mole });
  }

  save() {
    const appearance = this.appearance();
    this.saving.set(true);
    this.loadError.set(false);
    this.http.put<{ appearance: unknown }>(this.endpoint, appearance)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.savedAppearance = appearance;
          if (this.appearance() === appearance) this.saved.set(true);
        },
        error: () => {
          this.saving.set(false);
          this.loadError.set(true);
        },
      });
  }

  reset() {
    if (!this.savedAppearance) {
      this.choosingBase.set(true); // aún no había Mii: vuelve a elegir uno base
      return;
    }
    this.update(this.savedAppearance);
    this.saved.set(true);
  }

  private update(next: MiiAppearance) {
    this.appearance.set(next);
    this.saved.set(false);
    this.refreshPreview();
  }

  private refreshPreview() {
    const appearance = this.appearance();
    this.zone.runOutsideAngular(() => {
      this.preview?.show(appearance).catch(() => this.zone.run(() => this.loadError.set(true)));
    });
  }

  /** Dibuja las miniaturas de la cara de la categoría abierta que falten o tengan otro color. */
  private async loadFaceThumbs() {
    const jobs: Promise<[string, string]>[] = [];
    for (const group of this.active().groups) {
      const source = group.thumbs;
      if (source.kind !== 'face') continue;
      const color = this.appearance().colors[source.color];
      for (const id of group.options) {
        const key = `${source.type}/${id}`;
        if (this.faceThumbColors.get(key) === color) continue;
        this.faceThumbColors.set(key, color);
        jobs.push(facePartThumbnail(source.type, id, color).then((url) => [key, url]));
      }
    }
    if (!jobs.length) return;
    // Mientras se dibujan se siguen viendo las anteriores; si alguna falla, el botón muestra su número.
    const done = await Promise.allSettled(jobs);
    const added = done.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    this.faceThumbs.update((thumbs) => ({ ...thumbs, ...Object.fromEntries(added) }));
  }
}
