import { describe, expect, it } from 'vitest'
import { rubberBand, swipeStep } from './swipeTabs'

const width = 390

describe('balayage entre onglets', () => {
  it("vers la droite, révèle l'onglet de gauche ; vers la gauche, celui de droite", () => {
    expect(swipeStep(200, 0, width)).toBe(-1)
    expect(swipeStep(-200, 0, width)).toBe(1)
  })

  it('un petit déplacement lent ne change pas d\'onglet', () => {
    expect(swipeStep(80, 0.1, width)).toBe(0)
  })

  it('un geste vif suffit, même court', () => {
    expect(swipeStep(-50, -0.8, width)).toBe(1)
  })

  it('revenir en arrière avant de lâcher annule, même loin', () => {
    expect(swipeStep(200, -0.6, width)).toBe(0)
  })

  it("au bout de la barre, l'écran résiste de plus en plus sans dépasser", () => {
    expect(Math.abs(rubberBand(100, width))).toBeLessThan(100)
    expect(Math.abs(rubberBand(width, width))).toBeLessThan(width / 2)
    expect(rubberBand(-100, width)).toBe(-rubberBand(100, width))
  })
})
