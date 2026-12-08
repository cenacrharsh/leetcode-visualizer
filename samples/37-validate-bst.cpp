// input: root = [2,1,3]
// input: root = [5,1,4,null,null,3,6]
// input: root = [5,4,6,null,null,3,7]
// expected: true
// expected: false
// expected: false
class Solution {
public:
    bool isValidBST(TreeNode* root) {
        return valid(root, LLONG_MIN, LLONG_MAX);
    }

    bool valid(TreeNode* node, long long lo, long long hi) {
        if (!node) return true;
        if (node->val <= lo || node->val >= hi) return false;
        return valid(node->left, lo, node->val) && valid(node->right, node->val, hi);
    }
};
