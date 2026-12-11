export interface SlideFile {
  path: string;
  title: string;
}

export interface PreviewProject {
  rootName: string;
  entryUrl: string;
  slides: SlideFile[];
  sources: SourceFile[];
  slideSelector: string;
}

export interface SourceFile {
  path: string;
}

export interface DeckStateMessage {
  type: 'classroom:deck-state';
  count: number;
  index: number;
  framework: 'reveal' | 'marked-sections' | 'manual-selector' | 'none';
}

export interface VisualSelectionNode {
  tag: string;
  id: string;
  classes: string[];
}

export interface VisualEditCapabilities {
  canMove: boolean;
  canResize: boolean;
  aspectLocked: boolean;
  reason: 'none' | 'animated' | 'transformed' | 'unsupported' | 'resize-unsupported';
}

export interface VisualStyleState {
  color: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
  textAlign: 'left' | 'center' | 'right' | 'justify';
  backgroundColor: string;
  borderColor: string;
  borderWidth: number;
}

export interface VisualSourceLocatorStep {
  tag: string;
  id: string;
  classes: string[];
  childIndex: number;
}

export interface VisualPendingEdit {
  locator: { steps: VisualSourceLocatorStep[]; fingerprintText: string; fingerprintAttributes: Record<string, string> };
  baseline: { text: string | null; styles: Record<string, { value: string; priority: string }> };
  current: { text: string | null; styles: Record<string, { value: string; priority: string }> };
}
