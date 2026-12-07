package expo.modules.gameview

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class GameViewModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("GameView")

    View(GameView::class) {
      Events("onMessage", "onLoad", "onCrash")

      // the page to open, e.g. "https://appassets.androidplatform.net/" (served from assets/game/)
      Prop("src") { view: GameView, src: String -> view.open(src) }

      AsyncFunction("post") { view: GameView, json: String -> view.post(json) }
    }
  }
}
