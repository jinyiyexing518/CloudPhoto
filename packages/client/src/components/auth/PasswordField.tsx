import { useState, type RefObject } from "react";

type PasswordFieldProps = {
  id: string;
  label: string;
  placeholder: string;
  autoComplete: "current-password" | "new-password";
  descriptionId?: string;
  invalid?: boolean;
} & (
  | { inputRef: RefObject<HTMLInputElement>; value?: never; onChange?: never }
  | { inputRef?: RefObject<HTMLInputElement>; value: string; onChange: (value: string) => void }
);

export default function PasswordField({
  id,
  label,
  value,
  onChange,
  placeholder,
  autoComplete,
  descriptionId,
  invalid,
  inputRef,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="auth-field">
      <label htmlFor={id}>{label}</label>
      <div className="auth-password">
        <input
          ref={inputRef}
          id={id}
          type={visible ? "text" : "password"}
          value={value}
          onChange={onChange && ((event) => onChange(event.target.value))}
          placeholder={placeholder}
          required
          autoComplete={autoComplete}
          aria-describedby={descriptionId}
          aria-invalid={invalid || undefined}
        />
        <button
          className="auth-password-toggle"
          type="button"
          onClick={() => setVisible((current) => !current)}
          aria-controls={id}
          aria-pressed={visible}
          aria-label={`${visible ? "隐藏" : "显示"}${label}`}
        >
          {visible ? "隐藏" : "显示"}
        </button>
      </div>
    </div>
  );
}
