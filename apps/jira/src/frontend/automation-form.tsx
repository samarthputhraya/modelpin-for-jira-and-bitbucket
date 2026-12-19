// The configuration form of a Modelpin action in Jira Automation (manifest `action` config, UI Kit). One field per
// action. Each change is passed to Automation with view.submit, which is also what enables the rule editor's Next
// button (Forge, automation-action: the form "loads in a pristine state with the Next button disabled ... implement
// onChange or onBlur handlers that call view.submit()"). Only the action's own declared input is ever submitted:
// Automation rejects a configuration with fields the manifest doesn't declare.

import React, { useEffect, useState } from "react";
import {
  ErrorMessage,
  Form,
  HelperMessage,
  Label,
  Text,
  Textfield,
  useForm,
  useProductContext,
} from "@forge/react";
import { events, view } from "@forge/bridge";

export interface FieldSpec {
  name: string;
  label: string;
  helper: string;
  placeholder?: string;
  type?: "number" | "text";
  /** The message shown under the field for a value Automation would refuse or the action would ignore, else null. */
  check: (value: string) => string | null;
  /** The inputs for the value exactly as shown: only this action's declared input. Submitted on every change, valid
   *  or not, so Automation never keeps an older value than the field shows; its own type and required checks then
   *  refuse to save an invalid one (verifier, 10 Nov 2026). */
  toInputs: (value: string) => Record<string, string | number>;
}

interface ActionExtension {
  data?: { inputs?: Record<string, unknown> };
  errors?: { invalidInputs?: Record<string, unknown> };
}

function FieldForm({
  spec,
  saved,
  invalid,
}: {
  spec: FieldSpec;
  saved: string;
  invalid: boolean;
}) {
  const [validating, setValidating] = useState(false);
  const { register, handleSubmit, getFieldId, trigger, formState } = useForm<
    Record<string, string>
  >({ defaultValues: { [spec.name]: saved } });

  useEffect(() => {
    // The rule editor's Next button starts disabled until the form submits once; submitting the saved value on load
    // lets an action whose only input is optional be added as it is.
    void view.submit(spec.toInputs(saved));
    // Automation validates the rule before saving it; the field is read-only meanwhile.
    const subscription = events.on(
      "AUTOMATION_ACTION_VALIDATE_RULE_EVENT",
      (payload?: { isValidating?: boolean }) =>
        setValidating(payload?.isValidating === true),
    );
    // A rule saved with a value Automation refused shows the field's error at once.
    if (invalid) void trigger();
    return () => {
      void subscription.then((s) => s.unsubscribe());
    };
  }, []);

  const { onChange, onBlur, ...field } = register(spec.name, {
    validate: (value: string) => spec.check(String(value ?? "")) ?? true,
    disabled: validating,
  });
  const error = formState.errors[spec.name]?.message;

  return (
    <Form
      onSubmit={handleSubmit((data) =>
        view.submit(spec.toInputs(String(data[spec.name] ?? ""))),
      )}
    >
      <Label labelFor={getFieldId(spec.name)}>{spec.label}</Label>
      <Textfield
        {...field}
        type={spec.type ?? "text"}
        placeholder={spec.placeholder}
        onChange={(event: { target: { value?: unknown } }) => {
          onChange(event);
          void view.submit(spec.toInputs(String(event?.target?.value ?? "")));
        }}
        onBlur={() => {
          onBlur();
          void trigger(spec.name);
        }}
      />
      {error ? (
        <ErrorMessage>{String(error)}</ErrorMessage>
      ) : (
        <HelperMessage>{spec.helper}</HelperMessage>
      )}
    </Form>
  );
}

export function ActionForm({ spec }: { spec: FieldSpec }) {
  const context = useProductContext();
  if (!context) return <Text>Loading…</Text>;
  const extension = (context.extension ?? {}) as ActionExtension;
  const raw = extension.data?.inputs?.[spec.name];
  const saved =
    typeof raw === "string" || typeof raw === "number" ? String(raw) : "";
  return (
    <FieldForm
      spec={spec}
      saved={saved}
      invalid={Object.keys(extension.errors?.invalidInputs ?? {}).length > 0}
    />
  );
}
