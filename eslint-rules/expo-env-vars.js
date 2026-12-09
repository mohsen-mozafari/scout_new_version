function isProcessEnv(node) {
  return (
    node?.type === 'MemberExpression' &&
    !node.computed &&
    node.object.type === 'Identifier' &&
    node.object.name === 'process' &&
    node.property.type === 'Identifier' &&
    node.property.name === 'env'
  );
}

const noDestructuring = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow destructuring process.env' },
    schema: [],
  },
  create(context) {
    function check(pattern, init) {
      if (pattern.type !== 'ObjectPattern' || !isProcessEnv(init)) return;
      context.report({
        node: pattern,
        message:
          'Expo only inlines env vars read as process.env.NAME. Destructured values are undefined in production builds.',
      });
    }
    return {
      VariableDeclarator(node) {
        check(node.id, node.init);
      },
      AssignmentExpression(node) {
        check(node.left, node.right);
      },
    };
  },
};

const noDynamic = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow computed process.env access' },
    schema: [],
  },
  create(context) {
    return {
      MemberExpression(node) {
        if (!node.computed || !isProcessEnv(node.object)) return;
        if (node.property.type === 'Literal' && typeof node.property.value === 'string') return;
        context.report({
          node,
          message:
            'Expo only inlines env vars read as process.env.NAME. Dynamic keys are undefined in production builds.',
        });
      },
    };
  },
};

module.exports = {
  meta: { name: 'env' },
  rules: {
    'no-env-var-destructuring': noDestructuring,
    'no-dynamic-env-var': noDynamic,
  },
};
