/** The score stone shows hud.score minus the points still travelling as light. */
export class ScoreLedger {
  private pending = 0;

  send(points: number): void {
    this.pending += points;
  }

  arrive(points: number): void {
    this.pending = Math.max(0, this.pending - points);
  }

  flush(): void {
    this.pending = 0;
  }

  display(hudScore: number): number {
    return Math.max(0, hudScore - this.pending);
  }

  reset(): void {
    this.pending = 0;
  }
}
