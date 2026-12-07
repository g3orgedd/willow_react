import { TemplateTabs } from './TemplateTabs';

export function CanvasWorkspace() {
  return (
    <section className="canvasWrap editorWorkspace">
      <div className="templateDropPrompt" aria-hidden="true">
        <span className="templateDropPrompt__icon" aria-hidden="true">
          <img src="/resourses/Icons/upload_file_24dp.svg" alt="" />
        </span>
        <span className="templateDropPrompt__text">Drop the file to open the template</span>
      </div>
      <TemplateTabs />
      <div className="canvasViewport" id="canvasViewport">
        <div className="rulerCorner" aria-hidden="true"></div>
        <canvas className="rulerCanvas rulerCanvas--top" id="rulerTop" aria-hidden="true"></canvas>
        <canvas className="rulerCanvas rulerCanvas--left" id="rulerLeft" aria-hidden="true"></canvas>
        <div className="canvasHost" id="canvasHost"></div>
        <div className="precisionMovePanel" id="precisionMovePanel" role="group" aria-label="Precise object movement" aria-hidden="true">
          <button
            className="precisionMoveButton precisionMoveButton--up"
            id="precisionMoveUp"
            type="button"
            data-precision-move="up"
            aria-label="Move selected object up 0.1 mm"
            disabled
          >
            <img src="/resourses/Icons/arrow_upward_24dp.svg" alt="" aria-hidden="true" />
          </button>
          <button
            className="precisionMoveButton precisionMoveButton--left"
            id="precisionMoveLeft"
            type="button"
            data-precision-move="left"
            aria-label="Move selected object left 0.1 mm"
            disabled
          >
            <img src="/resourses/Icons/arrow_back_24dp.svg" alt="" aria-hidden="true" />
          </button>
          <div className="precisionMoveStep">
            <select id="precisionMoveStep" className="select" aria-label="Move step (mm)" />
          </div>
          <button
            className="precisionMoveButton precisionMoveButton--right"
            id="precisionMoveRight"
            type="button"
            data-precision-move="right"
            aria-label="Move selected object right 0.1 mm"
            disabled
          >
            <img src="/resourses/Icons/arrow_forward_24dp.svg" alt="" aria-hidden="true" />
          </button>
          <button
            className="precisionMoveButton precisionMoveButton--down"
            id="precisionMoveDown"
            type="button"
            data-precision-move="down"
            aria-label="Move selected object down 0.1 mm"
            disabled
          >
            <img src="/resourses/Icons/arrow_downward_24dp.svg" alt="" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="statusbar" role="group" aria-label="Editor status">
        <div id="statusLeft" className="statusbar__selection">
          <div className="statusbar__group statusbar__object">
            <img id="statusObjectIcon" className="statusbar__icon" alt="" aria-hidden="true" hidden />
            <span id="statusSummary" className="statusbar__name">Open a CIFF file (.ciff/.xml).</span>
            <span id="statusType" className="statusbar__type" hidden />
            <span id="statusWarning" className="statusbar__warning" role="img" aria-label="Object is outside the printable area" hidden>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 3 22 21H2Z" /><path d="M12 9v5m0 3v1" /></svg>
            </span>
          </div>
          <div id="statusPosition" className="statusbar__group statusbar__position" hidden>
            <span id="statusPositionX" className="statusbar__pair"><span className="statusbar__label">X</span><span id="statusX" className="statusbar__number" /></span>
            <span id="statusPositionY" className="statusbar__pair"><span className="statusbar__label">Y</span><span id="statusY" className="statusbar__number" /></span>
          </div>
          <div id="statusSize" className="statusbar__group statusbar__size" hidden>
            <span className="statusbar__label">W × H</span>
            <span className="statusbar__pair"><span id="statusWidth" className="statusbar__number" /><span className="statusbar__label">×</span><span id="statusHeight" className="statusbar__number" /></span>
            <span className="statusbar__unit">mm</span>
          </div>
        </div>
        <div id="statusRight" className="statusbar__group statusbar__cursor">
          <svg className="statusbar__cursorIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="12" cy="12" r="6" /><path d="M12 2v5m0 10v5M2 12h5m10 0h5" /></svg>
          <span className="statusbar__pair"><span className="statusbar__label">X</span><span id="statusCursorX" className="statusbar__number">—</span></span>
          <span className="statusbar__pair"><span className="statusbar__label">Y</span><span id="statusCursorY" className="statusbar__number">—</span></span>
          <span className="statusbar__unit">mm</span>
        </div>
      </div>
    </section>
  );
}
