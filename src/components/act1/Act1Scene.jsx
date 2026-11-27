import CentralStar from './CentralStar'
import SpiralDust from './SpiralDust'
import { useHoldToIgnite } from '../../hooks/useHoldToIgnite'

export default function Act1Scene() {
  const holdProgressRef = useHoldToIgnite(true)

  return (
    <group name="act-1-scene">
      <SpiralDust holdProgressRef={holdProgressRef} />
      <CentralStar holdProgressRef={holdProgressRef} />
    </group>
  )
}
