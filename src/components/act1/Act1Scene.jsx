import CentralStar from './CentralStar'
import { useHoldToIgnite } from '../../hooks/useHoldToIgnite'

export default function Act1Scene() {
  const holdProgressRef = useHoldToIgnite(true)

  return (
    <group name="act-1-scene">
      <CentralStar holdProgressRef={holdProgressRef} />
    </group>
  )
}
