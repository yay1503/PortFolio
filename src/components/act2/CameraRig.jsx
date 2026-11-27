import { useEffect } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { supernovaTimelineRef } from '../../store/usePortfolioStore'

const DETONATE_START = 0.85
const SHAKE_DURATION = 0.9

export default function CameraRig() {
  const camera = useThree((state) => state.camera)

  useEffect(() => {
    return () => {
      camera.position.set(0, 0, 6)
      camera.rotation.set(0, 0, 0)
    }
  }, [camera])

  useFrame(() => {
    const elapsed = supernovaTimelineRef.current.elapsed

    if (elapsed < DETONATE_START) {
      camera.position.set(0, 0, 6)
      camera.rotation.set(0, 0, 0)
      return
    }

    const sinceDetonate = elapsed - DETONATE_START
    if (sinceDetonate >= SHAKE_DURATION) {
      camera.position.set(0, 0, 6)
      camera.rotation.set(0, 0, 0)
      return
    }

    const norm = sinceDetonate / SHAKE_DURATION
    const trauma = Math.pow(1 - norm, 2.2)

    const sx =
      Math.sin(sinceDetonate * 73.0) * 0.6 +
      Math.sin(sinceDetonate * 131.0 + 1.1) * 0.4
    const sy =
      Math.cos(sinceDetonate * 83.0 + 0.5) * 0.6 +
      Math.sin(sinceDetonate * 149.0 + 2.3) * 0.4
    const sr =
      Math.sin(sinceDetonate * 67.0 + 1.7) * 0.65 +
      Math.cos(sinceDetonate * 113.0) * 0.35

    camera.position.set(
      sx * 0.28 * trauma,
      sy * 0.24 * trauma,
      6 + Math.sin(sinceDetonate * 16.0) * 0.14 * trauma,
    )
    camera.rotation.set(
      sy * 0.016 * trauma,
      sx * 0.016 * trauma,
      sr * 0.035 * trauma,
    )
  })

  return null
}
