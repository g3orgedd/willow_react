type ModalCloseButtonProps = {
  dismissAction?: string;
  label?: string;
  onClick?: () => void;
};

export function ModalCloseButton({ dismissAction, label = 'Close', onClick }: ModalCloseButtonProps) {
  return (
    <button className="btn btn--text modal__close" type="button" aria-label={label} data-modal-dismiss={dismissAction} onClick={onClick}>
      <img className="iconButton__icon" src="/resourses/Icons/close_24dp.svg" alt="" aria-hidden="true" />
    </button>
  );
}
