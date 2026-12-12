import { useEffect, useRef, useState } from 'react';

/**
 * Accessible dropdown menu closing on outside click or Escape key.
 */
export default function Dropdown({ trigger, children, alignRight = true }) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef(null);

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }

    const handleClickOutside = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className="ui-dropdown">
      {trigger({
        isOpen,
        toggle: () => setIsOpen((prev) => !prev),
      })}

      {isOpen && (
        <div
          className="ui-dropdown-menu"
          role="menu"
          style={alignRight ? undefined : { left: 0, right: 'auto' }}
        >
          {typeof children === 'function'
            ? children({ close: () => setIsOpen(false) })
            : children}
        </div>
      )}
    </div>
  );
}
