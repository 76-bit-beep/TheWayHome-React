import {createContext, useContext, useId, useState} from 'react'
import './AdminAccordion.css'

const Group = createContext(null)

export function AdminAccordion({children}) {
  const [active, setActive] = useState(null)
  function navigate(event) {
    if (!event.target.classList.contains('option-trigger')) return
    const buttons = [...event.currentTarget.querySelectorAll('.option-trigger')]
    const index = buttons.indexOf(event.target)
    const next = {
      ArrowDown: (index + 1) % buttons.length,
      ArrowUp: (index + buttons.length - 1) % buttons.length,
      Home: 0,
      End: buttons.length - 1
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    buttons[next].focus()
  }

  return <Group.Provider value={{active, setActive}}>
    <div className="admin-accordion" onKeyDown={navigate}>{children}</div>
  </Group.Provider>
}

export function Option({title, summary, children}) {
  const id = useId()
  const {active, setActive} = useContext(Group)
  const open = active === id
  return <div className="admin-option">
    <h4>
      <button type="button" className="option-trigger" id={id} aria-expanded={open}
        aria-controls={id + '-panel'} onClick={() => setActive(open ? null : id)}>
        <span>{title}</span>
        {summary && <span className="option-summary">{summary}</span>}
      </button>
    </h4>
    <div id={id + '-panel'} role="region" aria-labelledby={id} hidden={!open} className="option-body">
      {children}
    </div>
  </div>
}

export function PaymentOptions({children}) {
  return <details className="payment-options">
    <summary>Advanced Payment Options</summary>
    <AdminAccordion>{children}</AdminAccordion>
  </details>
}
