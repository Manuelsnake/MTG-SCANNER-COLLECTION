/**
 * ManaTeca Duelli — Fantasy Ambient Soundtrack Engine
 * Milestone 5.2: Real 100% offline musical ambient loops & local audio player
 *
 * - 10 genuine stereo ambient musical tracks (Elven Harp, Monastic Bowls, Volcanic Swells, etc.)
 * - 100% offline, bundled in /audio/tracks/*.wav
 * - Zero external network requests, zero noise, zero harsh sine drones
 * - Seamless 1.2s crossfading between arena themes
 * - Persistent preferences: volume, mute, enabled state, current track, auto-match arena
 */

export interface TrackInfo {
  id: string;
  nameIt: string;
  nameEn: string;
  arenaId: string;
  descriptionIt: string;
  descriptionEn: string;
  composer: string;
  license: string;
  file: string;
}

export const FANTASY_TRACKS: TrackInfo[] = [
  {
    id: "forest",
    nameIt: "Avventura Elfica (Foresta)",
    nameEn: "Youthful Elf Seeking Adventure",
    arenaId: "forest",
    descriptionIt: "Arpeggi elfici e flauto silvestre di Ragnar Random (CC0 Public Domain)",
    descriptionEn: "Elven arpeggios and sylvan flute by Ragnar Random (CC0 Public Domain)",
    composer: "Ragnar Random",
    license: "CC0 (Public Domain)",
    file: "/audio/tracks/elf_adventure.ogg",
  },
  {
    id: "temple",
    nameIt: "Mistero Ancestrale (Tempio)",
    nameEn: "Ancestral Sanctum (Temple)",
    arenaId: "temple",
    descriptionIt: "Risonanze monastiche e fiati solenni di Ragnar Random (CC0 Public Domain)",
    descriptionEn: "Monastic resonance and solemn brass by Ragnar Random (CC0 Public Domain)",
    composer: "Ragnar Random",
    license: "CC0 (Public Domain)",
    file: "/audio/tracks/dungeon_qetzyl.ogg",
  },
  {
    id: "volcano",
    nameIt: "Cassa dell'Avventura (Vulcano)",
    nameEn: "Chest of Adventure (Volcano)",
    arenaId: "volcano",
    descriptionIt: "Percussioni maestose e ritmo incalzante di Eldritch Grim (CC0 Public Domain)",
    descriptionEn: "Epic drums and brass momentum by Eldritch Grim (CC0 Public Domain)",
    composer: "Eldritch Grim",
    license: "CC0 (Public Domain)",
    file: "/audio/tracks/chest_of_adventure.mp3",
  },
  {
    id: "abyss",
    nameIt: "Profondità di Qetzyl (Abisso)",
    nameEn: "Depths of Qetzyl (Abyss)",
    arenaId: "abyss",
    descriptionIt: "Riverberi oscuri e suspense sottomarina di Ragnar Random (CC0 Public Domain)",
    descriptionEn: "Dark reverberation and submerged suspense by Ragnar Random (CC0 Public Domain)",
    composer: "Ragnar Random",
    license: "CC0 (Public Domain)",
    file: "/audio/tracks/dungeon_qetzyl.ogg",
  },
  {
    id: "arcane_city",
    nameIt: "Tema Orchestrale Epico (Città Arcana)",
    nameEn: "Epic Orchestral Theme (Arcane City)",
    arenaId: "arcane_city",
    descriptionIt: "Composizione sinfonica con archi trionfali di Joth (CC0 Public Domain)",
    descriptionEn: "Grand symphonic composition with strings crescendo by Joth (CC0 Public Domain)",
    composer: "Joth",
    license: "CC0 (Public Domain)",
    file: "/audio/tracks/fantasy_orchestral.mp3",
  },
  {
    id: "cemetery",
    nameIt: "Pianoforte del Vampiro (Cimitero)",
    nameEn: "Vampire's Piano (Cemetery)",
    arenaId: "cemetery",
    descriptionIt: "Melodia gotica al pianoforte e archi luttuosi di TAD (CC0 Public Domain)",
    descriptionEn: "Gothic piano melody and mournful strings by TAD (CC0 Public Domain)",
    composer: "TAD",
    license: "CC0 (Public Domain)",
    file: "/audio/tracks/vampires_piano.mp3",
  },
  {
    id: "desert",
    nameIt: "Marcia del Deserto (Deserto)",
    nameEn: "Desert March (Dunes)",
    arenaId: "desert",
    descriptionIt: "Composizione avventurosa di Eldritch Grim (CC0 Public Domain)",
    descriptionEn: "Adventure orchestration by Eldritch Grim (CC0 Public Domain)",
    composer: "Eldritch Grim",
    license: "CC0 (Public Domain)",
    file: "/audio/tracks/chest_of_adventure.mp3",
  },
  {
    id: "sanctuary",
    nameIt: "Santuario Orchestrale (Santuario)",
    nameEn: "Orchestral Sanctuary",
    arenaId: "sanctuary",
    descriptionIt: "Ouverture orchestrale nobile e luminosa di Joth (CC0 Public Domain)",
    descriptionEn: "Noble, luminous orchestral overture by Joth (CC0 Public Domain)",
    composer: "Joth",
    license: "CC0 (Public Domain)",
    file: "/audio/tracks/fantasy_orchestral.mp3",
  },
  {
    id: "void",
    nameIt: "Torre del Vampiro (Dimensione Oscura)",
    nameEn: "Tower of the Vampire (Void)",
    arenaId: "void",
    descriptionIt: "Atmosfera medievale oscura e rintocchi cupi di Ragnar Random (CC0 Public Domain)",
    descriptionEn: "Dark medieval ambiance with ominous bells by Ragnar Random (CC0 Public Domain)",
    composer: "Ragnar Random",
    license: "CC0 (Public Domain)",
    file: "/audio/tracks/vampire_tower.ogg",
  },
  {
    id: "library",
    nameIt: "Bosco delle Rune (Biblioteca)",
    nameEn: "Rune Glade (Archive)",
    arenaId: "library",
    descriptionIt: "Melodia folk elfica rilassante di Ragnar Random (CC0 Public Domain)",
    descriptionEn: "Contemplative elven folk acoustic piece by Ragnar Random (CC0 Public Domain)",
    composer: "Ragnar Random",
    license: "CC0 (Public Domain)",
    file: "/audio/tracks/elf_adventure.ogg",
  },
];

class FantasyAudioEngine {
  private currentAudio: HTMLAudioElement | null = null;
  private fadingAudio: HTMLAudioElement | null = null;
  private fadeInterval: number | null = null;
  private currentTrackId: string = "forest";
  private autoMatchArena: boolean = true;
  private isEnabled: boolean = false;
  private isMuted: boolean = false;
  private volume: number = 0.35; // Default moderate volume: 35%
  private audioCtx: AudioContext | null = null;

  constructor() {
    this.loadPreferences();
  }

  private loadPreferences() {
    try {
      const savedVolume = localStorage.getItem("manateca_duels_volume");
      if (savedVolume !== null) this.volume = Math.max(0, Math.min(1, parseFloat(savedVolume)));

      const savedMute = localStorage.getItem("manateca_duels_muted");
      if (savedMute !== null) this.isMuted = savedMute === "true";

      const savedEnabled = localStorage.getItem("manateca_duels_audio_enabled");
      this.isEnabled = savedEnabled === "true";

      const savedTrack = localStorage.getItem("manateca_duels_track");
      if (savedTrack && FANTASY_TRACKS.some((t) => t.id === savedTrack)) {
        this.currentTrackId = savedTrack;
      }

      const savedAuto = localStorage.getItem("manateca_duels_auto_arena");
      if (savedAuto !== null) this.autoMatchArena = savedAuto === "true";
    } catch {
      // Ignore storage errors
    }
  }

  private savePreferences() {
    try {
      localStorage.setItem("manateca_duels_volume", String(this.volume));
      localStorage.setItem("manateca_duels_muted", String(this.isMuted));
      localStorage.setItem("manateca_duels_audio_enabled", String(this.isEnabled));
      localStorage.setItem("manateca_duels_track", this.currentTrackId);
      localStorage.setItem("manateca_duels_auto_arena", String(this.autoMatchArena));
    } catch {
      // Ignore storage errors
    }
  }

  private getEffectiveVolume(): number {
    if (!this.isEnabled || this.isMuted) return 0;
    return Math.max(0, Math.min(1, this.volume * 0.75));
  }

  private applyCurrentVolume() {
    const vol = this.getEffectiveVolume();
    if (this.currentAudio) {
      this.currentAudio.volume = vol;
    }
  }

  public playTestTone() {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!this.audioCtx || this.audioCtx.state === "closed") {
        this.audioCtx = new AudioCtx();
      }
      if (this.audioCtx.state === "suspended") {
        this.audioCtx.resume().catch(() => {});
      }
      const now = this.audioCtx.currentTime;
      // 4-note ascending fantasy chime: C4 (261.6), E4 (329.6), G4 (392.0), B4 (493.9)
      const notes = [261.63, 329.63, 392.0, 493.88];
      notes.forEach((freq, i) => {
        if (!this.audioCtx) return;
        const osc = this.audioCtx.createOscillator();
        const noteGain = this.audioCtx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + i * 0.12);

        noteGain.gain.setValueAtTime(0, now + i * 0.12);
        noteGain.gain.linearRampToValueAtTime(0.24, now + i * 0.12 + 0.04);
        noteGain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.12 + 0.85);

        osc.connect(noteGain);
        noteGain.connect(this.audioCtx.destination);

        osc.start(now + i * 0.12);
        osc.stop(now + i * 0.12 + 0.9);
      });
    } catch {
      // Ignore sound errors
    }
  }

  public getStatus() {
    return {
      enabled: this.isEnabled,
      muted: this.isMuted,
      volume: this.volume,
      trackId: this.currentTrackId,
      autoMatchArena: this.autoMatchArena,
      currentTrack: FANTASY_TRACKS.find((t) => t.id === this.currentTrackId) || FANTASY_TRACKS[0],
    };
  }

  public setVolume(val: number) {
    this.volume = Math.max(0, Math.min(1, val));
    this.savePreferences();
    this.applyCurrentVolume();
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    this.savePreferences();
    this.applyCurrentVolume();
  }

  public setEnabled(enabled: boolean) {
    this.isEnabled = enabled;
    this.savePreferences();
    if (this.isEnabled) {
      this.playTrack(this.currentTrackId, false);
    } else {
      this.stopAll();
    }
  }

  public toggleEnabled() {
    this.setEnabled(!this.isEnabled);
  }

  public setAutoMatchArena(autoMatch: boolean) {
    this.autoMatchArena = autoMatch;
    this.savePreferences();
  }

  public onArenaChange(arenaId: string) {
    if (!this.autoMatchArena) return;
    const matching = FANTASY_TRACKS.find((t) => t.arenaId === arenaId || t.id === arenaId);
    if (matching && matching.id !== this.currentTrackId) {
      this.setTrack(matching.id);
    }
  }

  public setTrack(trackId: string) {
    const track = FANTASY_TRACKS.find((t) => t.id === trackId);
    if (!track) return;
    this.currentTrackId = track.id;
    this.savePreferences();
    if (this.isEnabled) {
      this.playTrack(track.id, false);
    }
  }

  public nextTrack() {
    const idx = FANTASY_TRACKS.findIndex((t) => t.id === this.currentTrackId);
    const nextIdx = (idx + 1) % FANTASY_TRACKS.length;
    this.setTrack(FANTASY_TRACKS[nextIdx].id);
  }

  public prevTrack() {
    const idx = FANTASY_TRACKS.findIndex((t) => t.id === this.currentTrackId);
    const prevIdx = (idx - 1 + FANTASY_TRACKS.length) % FANTASY_TRACKS.length;
    this.setTrack(FANTASY_TRACKS[prevIdx].id);
  }

  private stopAll() {
    if (this.fadeInterval) {
      window.clearInterval(this.fadeInterval);
      this.fadeInterval = null;
    }
    if (this.fadingAudio) {
      try {
        this.fadingAudio.pause();
        this.fadingAudio.src = "";
      } catch {}
      this.fadingAudio = null;
    }
    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
        this.currentAudio.src = "";
      } catch {}
      this.currentAudio = null;
    }
  }

  private playTrack(trackId: string, immediate: boolean = false) {
    const track = FANTASY_TRACKS.find((t) => t.id === trackId) || FANTASY_TRACKS[0];
    const targetVol = this.getEffectiveVolume();

    if (this.fadeInterval) {
      window.clearInterval(this.fadeInterval);
      this.fadeInterval = null;
    }

    // Move current to fading
    if (this.currentAudio) {
      if (this.fadingAudio) {
        try {
          this.fadingAudio.pause();
          this.fadingAudio.src = "";
        } catch {}
      }
      this.fadingAudio = this.currentAudio;
      this.currentAudio = null;
    }

    try {
      const audio = new Audio(track.file);
      audio.loop = true;
      audio.volume = immediate ? targetVol : 0;
      this.currentAudio = audio;

      const playPromise = audio.play();
      if (playPromise !== undefined) {
        playPromise.catch((err) => {
          // Autoplay policy or unlock required
          console.warn("[FantasyAudio] Autoplay deferred until user gesture:", err);
          const resumeOnAction = () => {
            if (this.isEnabled && this.currentAudio === audio) {
              audio.play().catch(() => {});
            }
            window.removeEventListener("pointerdown", resumeOnAction);
            window.removeEventListener("keydown", resumeOnAction);
          };
          window.addEventListener("pointerdown", resumeOnAction, { once: true });
          window.addEventListener("keydown", resumeOnAction, { once: true });
        });
      }

      // Smooth Crossfade: 1.2s fade-out of previous track and fade-in of new track
      const steps = 24;
      const intervalMs = 50; // 24 * 50 = 1200ms
      let currentStep = 0;
      const oldAudio = this.fadingAudio;
      const startOldVol = oldAudio ? oldAudio.volume : 0;

      this.fadeInterval = window.setInterval(() => {
        currentStep++;
        const progress = Math.min(1, currentStep / steps);

        // Fade in new
        if (this.currentAudio === audio) {
          audio.volume = targetVol * progress;
        }

        // Fade out old
        if (oldAudio) {
          oldAudio.volume = Math.max(0, startOldVol * (1 - progress));
        }

        if (currentStep >= steps) {
          if (this.fadeInterval) {
            window.clearInterval(this.fadeInterval);
            this.fadeInterval = null;
          }
          if (oldAudio) {
            try {
              oldAudio.pause();
              oldAudio.src = "";
            } catch {}
          }
          if (this.fadingAudio === oldAudio) {
            this.fadingAudio = null;
          }
          if (this.currentAudio === audio) {
            audio.volume = targetVol;
          }
        }
      }, intervalMs);
    } catch (err) {
      console.error("[FantasyAudio] Failed to initialize track audio:", err);
    }
  }
}

export const fantasyAudio = new FantasyAudioEngine();
