const MESSAGE =
  "Keep 'left' and 'right' in SafeAreaView edges, or use <Screen>. iPhone Duo reports its status strip as a right inset and landscape iPhones report the notch as a side inset, so dropping them puts content under system UI.";

function elementName(node) {
  if (node.type === 'JSXIdentifier') return node.name;
  if (node.type === 'JSXMemberExpression') return node.property.name;
  return null;
}

function droppedSides(expression) {
  if (expression.type === 'ArrayExpression') {
    const sides = new Set();
    for (const element of expression.elements) {
      if (!element || element.type !== 'Literal' || typeof element.value !== 'string') return [];
      sides.add(element.value);
    }
    return ['left', 'right'].filter((side) => !sides.has(side));
  }

  if (expression.type === 'ObjectExpression') {
    const modes = new Map();
    for (const prop of expression.properties) {
      if (prop.type !== 'Property' || prop.computed) return [];
      const key = prop.key.type === 'Identifier' ? prop.key.name : prop.key.value;
      if (prop.value.type !== 'Literal') return [];
      modes.set(key, prop.value.value);
    }
    return ['left', 'right'].filter((side) => !modes.has(side) || modes.get(side) === 'off');
  }

  return [];
}

const requireHorizontalSafeArea = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow SafeAreaView edges that drop the left or right inset' },
    schema: [],
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (elementName(node.name) !== 'SafeAreaView') return;
        const edges = node.attributes.find(
          (attr) => attr.type === 'JSXAttribute' && attr.name.name === 'edges',
        );
        if (!edges || edges.value?.type !== 'JSXExpressionContainer') return;
        if (droppedSides(edges.value.expression).length === 0) return;
        context.report({ node: edges, message: MESSAGE });
      },
    };
  },
};

module.exports = {
  meta: { name: 'layout' },
  rules: { 'require-horizontal-safe-area': requireHorizontalSafeArea },
};
