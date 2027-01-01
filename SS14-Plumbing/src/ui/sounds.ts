/** The game's sounds. They load with the first click or key, because browsers keep a page quiet until then. */
export type Sound = "build" | "beep" | "click" | "glug" | "screwdriver";

const FILES: Record<Sound, string> = {
  build: new URL("../assets/sounds/build.mp3", import.meta.url).href,
  beep: new URL("../assets/sounds/beep.mp3", import.meta.url).href,
  click: new URL("../assets/sounds/click.mp3", import.meta.url).href,
  glug: new URL("../assets/sounds/glug.mp3", import.meta.url).href,
  screwdriver: new URL("../assets/sounds/screwdriver.mp3", import.meta.url).href,
};
const VOLUME = 0.35;

export class Sounds {
  on: boolean;
  private context: AudioContext | null = null;
  private readonly loaded = new Map<Sound, AudioBuffer>();

  constructor(on: boolean) {
    this.on = on;
    const wake = () => {
      if (this.on) void this.load();
    };
    addEventListener("pointerdown", wake);
    addEventListener("keydown", wake);
  }

  private async load(): Promise<void> {
    if (this.context) return void this.context.resume();
    const context = this.context = new AudioContext();
    await Promise.all((Object.keys(FILES) as Sound[]).map(async (name) => {
      const file = await (await fetch(FILES[name])).arrayBuffer();
      this.loaded.set(name, await context.decodeAudioData(file));
    }));
  }

  play(name: Sound): void {
    const buffer = this.loaded.get(name);
    if (!this.on || !buffer || !this.context) return;
    const source = new AudioBufferSourceNode(this.context, { buffer });
    source.connect(new GainNode(this.context, { gain: VOLUME })).connect(this.context.destination);
    source.start();
  }
}
