// input: root = [3,9,20,null,null,15,7]
// input: root = [1,null,2]
// input: root = []
// expected: 3
// expected: 2
// expected: 0
class Solution {
public:
    int maxDepth(TreeNode* root) {
        if (!root) return 0;
        int left = maxDepth(root->left);
        int right = maxDepth(root->right);
        return 1 + max(left, right);
    }
};
