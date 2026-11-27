import { useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { liveHoldProgressRef, usePortfolioStore } from '../store/usePortfolioStore'

const CHARGE_DURATION = 2.8
const DECAY_LAMBDA = 3.8

export function useHoldToIgnite(enabled = true) {
  const gl = useThree((state) => state.gl)

  const pointerHeldRef = useRef(false)
  const spaceHeldRef = useRef(false)
  const isHoldingRef = useRef(false)
  const holdProgressRef = useRef(0)
  const ignitedRef = useRef(false)
  const lastSyncedRef = useRef(0)

  useEffect(() => {
    if (!enabled) return

    const domElement = gl.domElement

    const updateHoldingState = () => {
      const nextHolding = pointerHeldRef.current || spaceHeldRef.current
      if (nextHolding !== isHoldingRef.current) {
        isHoldingRef.current = nextHolding
        usePortfolioStore.getState().setIsHolding(nextHolding)
      }
    }

    const onPointerDown = (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return
      pointerHeldRef.current = true
      updateHoldingState()
    }

    const onPointerUp = () => {
      if (!pointerHeldRef.current) return
      pointerHeldRef.current = false
      updateHoldingState()
    }

    const onKeyDown = (event) => {
      if (event.code !== 'Space' || event.repeat) return
      const target = event.target
      const tagName = target?.tagName
      if (
        tagName === 'INPUT' ||
        tagName === 'TEXTAREA' ||
        tagName === 'SELECT' ||
        tagName === 'BUTTON' ||
        tagName === 'A' ||
        target?.isContentEditable
      ) {
        return
      }
      event.preventDefault()
      spaceHeldRef.current = true
      updateHoldingState()
    }

    const onKeyUp = (event) => {
      if (event.code !== 'Space') return
      if (!spaceHeldRef.current) return
      spaceHeldRef.current = false
      updateHoldingState()
    }

    const onBlur = () => {
      pointerHeldRef.current = false
      spaceHeldRef.current = false
      updateHoldingState()
    }

    domElement.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)

    return () => {
      domElement.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      pointerHeldRef.current = false
      spaceHeldRef.current = false
      if (isHoldingRef.current) {
        isHoldingRef.current = false
        usePortfolioStore.getState().setIsHolding(false)
      }
    }
  }, [enabled, gl])

  useFrame((_, delta) => {
    if (!enabled) return

    const dt = Math.min(delta, 0.5)
    let next = holdProgressRef.current

    if (isHoldingRef.current) {
      next = Math.min(1, next + dt / CHARGE_DURATION)
    } else if (next > 0) {
      next = THREE.MathUtils.damp(next, 0, DECAY_LAMBDA, dt)
      if (next < 0.001) {
        next = 0
      }
    }

    holdProgressRef.current = next
    liveHoldProgressRef.current = next

    if (next >= 1 && !ignitedRef.current) {
      ignitedRef.current = true
      console.log('IGNITION READY')
    } else if (next < 0.99 && ignitedRef.current) {
      ignitedRef.current = false
    }

    if (
      Math.abs(next - lastSyncedRef.current) >= 0.02 ||
      (next === 0 && lastSyncedRef.current !== 0) ||
      (next === 1 && lastSyncedRef.current !== 1)
    ) {
      lastSyncedRef.current = next
      usePortfolioStore.getState().setHoldProgress(next)
    }
  })

  return holdProgressRef
}
