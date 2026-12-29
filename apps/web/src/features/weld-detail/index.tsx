import type { WeldDetailViewProps } from './contract.ts'
import { CheckResults } from './CheckResults.tsx'
import { DecisionPanel } from './DecisionPanel.tsx'
import { Evidence } from './Evidence.tsx'
import { Header } from './Header.tsx'
import { Player } from './Player.tsx'
import { Signals } from './Signals.tsx'
import { useWeldClock } from './useWeldClock.ts'
import styles from './WeldDetailView.module.css'

export type { WeldDetailViewProps } from './contract.ts'

export function WeldDetailView(props: WeldDetailViewProps) {
  // Keyed by weld, so the position and an unsent note never carry over to another record.
  return <View key={props.detail.uid} {...props} />
}

function View({ detail, signals, zoom, onZoomChange, ...decisionProps }: WeldDetailViewProps) {
  const [clock, attachMedia] = useWeldClock({
    durationMs: detail.durationMs,
    offsetMs: detail.video?.offsetMs ?? null,
  })
  return (
    <div className={styles.view}>
      <Header detail={detail} />
      <div className={styles.columns}>
        <div className={styles.column}>
          <div className={styles.stage} data-tour="stage">
            <div className={styles.clip}>
              <Player video={detail.video} clock={clock} onMedia={attachMedia} />
            </div>
            <Signals
              detail={detail}
              signals={signals}
              clock={clock}
              zoom={zoom}
              onZoomChange={onZoomChange}
            />
          </div>
          <CheckResults detail={detail} />
        </div>
        <div className={`${styles.column} ${styles.side}`}>
          <DecisionPanel
            reviews={detail.reviews}
            evaluationNo={detail.evaluation.evaluationNo}
            {...decisionProps}
          />
          <Evidence entries={detail.evidence} />
        </div>
      </div>
    </div>
  )
}
