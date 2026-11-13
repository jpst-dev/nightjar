import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import { menuMove, useEscapeLayer } from "./layers";

export type MenuItem<Id extends string> = {
  id: Id;
  label: string;
  danger?: boolean;
  /** A second, muted line under the label. */
  hint?: string;
  /** Set (true or false) makes it a `menuitemradio`; true also shows a check mark. */
  checked?: boolean;
} & ({ icon: IconName; mark?: ReactNode } | { icon?: undefined; mark: ReactNode });

export type MenuButtonProps<Id extends string> = {
  label: string;
  icon: IconName;
  /** Replaces the icon, the label and the chevron inside the button; the label stays its tooltip. */
  content?: ReactNode;
  className: string;
  items: MenuItem<Id>[];
  onSelect(id: Id): void;
  /** Only the icon shows: the label is the button's name and tooltip, with no chevron (a row's ⋯). */
  iconOnly?: boolean;
  /** `data-*` attributes on the button, e.g. where Shell finds it again. */
  data?: Record<`data-${string}`, string | number>;
};

/** Mounted only while open, so its Escape layer exists only then. `onClose` must be stable. */
function MenuList<Id extends string>(p: {
  label: string;
  items: MenuItem<Id>[];
  onChoose(id: Id): void;
  onClose(): void;
  listRef: { current: HTMLDivElement | null };
}) {
  const { listRef, onClose } = p;
  useEscapeLayer(onClose);
  useEffect(() => {
    listRef.current?.querySelector("button")?.focus();
  }, [listRef]);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      // The button that opened it handles its own click (toggle), so ignore its wrapper.
      const wrap = listRef.current?.parentElement;
      if (wrap && !wrap.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [listRef, onClose]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // The key that opened the menu, still held: its repeats land here and must not choose an item.
    if (e.repeat && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      return;
    }
    // Tab does not walk out of an open menu: it closes it, and `onClose` puts the focus back on the button.
    if (e.key === "Tab") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const buttons = [...e.currentTarget.querySelectorAll("button")];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[menuMove(buttons.length, index, e.key)]?.focus();
  };

  return (
    <div ref={listRef} className="menu" role="menu" aria-label={p.label} onKeyDown={onKeyDown}>
      <MenuItems items={p.items} onChoose={p.onChoose} />
    </div>
  );
}

/** The item buttons of an open menu. */
export function MenuItems<Id extends string>(p: { items: MenuItem<Id>[]; onChoose(id: Id): void }) {
  return (
    <>
      {p.items.map((item) => (
        <button
          key={item.id}
          type="button"
          role={item.checked === undefined ? "menuitem" : "menuitemradio"}
          aria-checked={item.checked}
          tabIndex={-1}
          className={item.danger ? "danger" : undefined}
          onClick={() => p.onChoose(item.id)}
        >
          {item.mark ?? (item.icon && <Icon name={item.icon} />)}
          {item.hint === undefined ? (
            item.label
          ) : (
            <span className="menu-text">
              <span>{item.label}</span>
              <span className="menu-hint">{item.hint}</span>
            </span>
          )}
          {item.checked && (
            <span className="menu-check">
              <Icon name="check" size={16} />
            </span>
          )}
        </button>
      ))}
    </>
  );
}

/** A button that opens a menu above itself. */
export function MenuButton<Id extends string>(p: MenuButtonProps<Id>) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Back to the button, unless the click focused something else (checked after the click's own focus change).
  const close = useCallback(() => {
    setOpen(false);
    setTimeout(() => {
      const a = document.activeElement;
      if (a === null || a === document.body) buttonRef.current?.focus();
    }, 0);
  }, []);

  const onButtonKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "Enter" && e.key !== " " && e.key !== "ArrowDown") return;
    e.preventDefault();
    setOpen(true);
    listRef.current?.querySelector("button")?.focus();
  };

  return (
    <div className="menu-wrap">
      <button
        ref={buttonRef}
        type="button"
        className={p.className}
        aria-haspopup="menu"
        aria-expanded={open}
        title={p.iconOnly || p.content ? p.label : undefined}
        aria-label={p.iconOnly ? p.label : undefined}
        {...p.data}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onButtonKey}
      >
        {p.content ?? (
          <>
            <Icon name={p.icon} />
            {!p.iconOnly && (
              <>
                {p.label}
                <Icon name="chev" size={14} />
              </>
            )}
          </>
        )}
      </button>
      {open && (
        <MenuList
          label={p.label}
          items={p.items}
          listRef={listRef}
          onClose={close}
          onChoose={(id) => {
            setOpen(false);
            // Whatever opens now (the diagnostics panel) sees this button as its opener.
            buttonRef.current?.focus();
            p.onSelect(id);
          }}
        />
      )}
    </div>
  );
}
