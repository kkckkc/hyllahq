import { widgetOf } from '../attributeTypes/registry';
import type { InputProps } from '../attributeTypes/widget';

/** The input that suits the type of the attribute. */
export const ValueInput = (props: InputProps) => {
  const { Input } = widgetOf(props.attribute.type);
  return <Input {...props} />;
};
