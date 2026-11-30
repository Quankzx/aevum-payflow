// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
    function decimals() external view returns (uint8);
}

/**
 * @title AevumMilestoneEscrow
 * @notice Programmable tUSD8 milestone invoice & escrow settlement protocol built for
 *         Aevum Builder Challenge #1 on QDay Aevum Testnet (Chain ID 44005).
 * @dev Non-custodial, reentrancy-protected, checks-effects-interactions compliant.
 */
contract AevumMilestoneEscrow {
    enum Status {
        Created,
        Funded,
        PartiallyReleased,
        Completed,
        Disputed,
        Refunded
    }

    struct Invoice {
        uint256 id;
        address payer;
        address payee;
        address arbiter;
        uint256 totalAmount;
        uint256 releasedAmount;
        uint64 createdAt;
        uint64 deadline;
        Status status;
        string referenceMemo;
    }

    IERC20 public immutable token;
    uint256 public nextInvoiceId = 1;
    uint256 public totalVolumeSettled;

    mapping(uint256 => Invoice) private _invoices;
    mapping(address => uint256[]) private _payerInvoices;
    mapping(address => uint256[]) private _payeeInvoices;

    uint256 private _locked = 1;

    modifier nonReentrant() {
        require(_locked == 1, "REENTRANT");
        _locked = 2;
        _;
        _locked = 1;
    }

    event InvoiceCreated(
        uint256 indexed invoiceId,
        address indexed payer,
        address indexed payee,
        address arbiter,
        uint256 totalAmount,
        uint64 deadline,
        string referenceMemo
    );

    event InvoiceFunded(uint256 indexed invoiceId, address indexed payer, uint256 amount);

    event MilestoneReleased(
        uint256 indexed invoiceId,
        address indexed payee,
        uint256 amount,
        uint256 cumulativeReleased,
        string milestoneNote
    );

    event InvoiceDisputed(uint256 indexed invoiceId, address indexed raisedBy, string reason);

    event DisputeResolved(
        uint256 indexed invoiceId,
        address indexed arbiter,
        uint256 payeePayout,
        uint256 payerRefund
    );

    event InvoiceRefunded(uint256 indexed invoiceId, address indexed payer, uint256 amount);

    constructor(address tUsd8Token) {
        require(tUsd8Token != address(0), "ZERO_TOKEN");
        token = IERC20(tUsd8Token);
    }

    function createInvoice(
        address payee,
        address arbiter,
        uint256 totalAmount,
        uint64 deadline,
        string calldata referenceMemo
    ) external returns (uint256 invoiceId) {
        require(payee != address(0) && payee != msg.sender, "INVALID_PAYEE");
        require(arbiter != address(0), "INVALID_ARBITER");
        require(totalAmount > 0, "ZERO_AMOUNT");
        require(deadline > block.timestamp, "PAST_DEADLINE");

        invoiceId = nextInvoiceId++;
        _invoices[invoiceId] = Invoice({
            id: invoiceId,
            payer: msg.sender,
            payee: payee,
            arbiter: arbiter,
            totalAmount: totalAmount,
            releasedAmount: 0,
            createdAt: uint64(block.timestamp),
            deadline: deadline,
            status: Status.Created,
            referenceMemo: referenceMemo
        });

        _payerInvoices[msg.sender].push(invoiceId);
        _payeeInvoices[payee].push(invoiceId);

        emit InvoiceCreated(
            invoiceId,
            msg.sender,
            payee,
            arbiter,
            totalAmount,
            deadline,
            referenceMemo
        );
    }

    function fundInvoice(uint256 invoiceId) external nonReentrant {
        Invoice storage inv = _invoices[invoiceId];
        require(inv.id != 0, "NOT_FOUND");
        require(inv.payer == msg.sender, "ONLY_PAYER");
        require(inv.status == Status.Created, "ALREADY_FUNDED");

        inv.status = Status.Funded;
        require(token.transferFrom(msg.sender, address(this), inv.totalAmount), "TRANSFER_FROM_FAILED");

        emit InvoiceFunded(invoiceId, msg.sender, inv.totalAmount);
    }

    function releaseMilestone(
        uint256 invoiceId,
        uint256 amount,
        string calldata milestoneNote
    ) external nonReentrant {
        Invoice storage inv = _invoices[invoiceId];
        require(inv.id != 0, "NOT_FOUND");
        require(inv.payer == msg.sender || inv.arbiter == msg.sender, "ONLY_PAYER_OR_ARBITER");
        require(
            inv.status == Status.Funded || inv.status == Status.PartiallyReleased,
            "NOT_RELEASABLE"
        );
        uint256 remaining = inv.totalAmount - inv.releasedAmount;
        require(amount > 0 && amount <= remaining, "INVALID_RELEASE_AMOUNT");

        inv.releasedAmount += amount;
        totalVolumeSettled += amount;
        inv.status = inv.releasedAmount == inv.totalAmount
            ? Status.Completed
            : Status.PartiallyReleased;

        require(token.transfer(inv.payee, amount), "TRANSFER_FAILED");

        emit MilestoneReleased(invoiceId, inv.payee, amount, inv.releasedAmount, milestoneNote);
    }

    function disputeInvoice(uint256 invoiceId, string calldata reason) external {
        Invoice storage inv = _invoices[invoiceId];
        require(inv.id != 0, "NOT_FOUND");
        require(inv.payer == msg.sender || inv.payee == msg.sender, "ONLY_PARTY");
        require(
            inv.status == Status.Funded || inv.status == Status.PartiallyReleased,
            "NOT_DISPUTABLE"
        );

        inv.status = Status.Disputed;
        emit InvoiceDisputed(invoiceId, msg.sender, reason);
    }

    function resolveDispute(uint256 invoiceId, uint256 payeePayout) external nonReentrant {
        Invoice storage inv = _invoices[invoiceId];
        require(inv.id != 0, "NOT_FOUND");
        require(inv.arbiter == msg.sender, "ONLY_ARBITER");
        require(inv.status == Status.Disputed, "NOT_DISPUTED");

        uint256 remaining = inv.totalAmount - inv.releasedAmount;
        require(payeePayout <= remaining, "EXCEEDS_REMAINING");
        uint256 payerRefund = remaining - payeePayout;

        inv.releasedAmount += payeePayout;
        totalVolumeSettled += payeePayout;
        inv.status = payeePayout > 0 ? Status.Completed : Status.Refunded;

        if (payeePayout > 0) {
            require(token.transfer(inv.payee, payeePayout), "PAYEE_TRANSFER_FAILED");
        }
        if (payerRefund > 0) {
            require(token.transfer(inv.payer, payerRefund), "PAYER_REFUND_FAILED");
        }

        emit DisputeResolved(invoiceId, msg.sender, payeePayout, payerRefund);
    }

    function refundExpired(uint256 invoiceId) external nonReentrant {
        Invoice storage inv = _invoices[invoiceId];
        require(inv.id != 0, "NOT_FOUND");
        require(inv.payer == msg.sender, "ONLY_PAYER");
        require(
            inv.status == Status.Funded || inv.status == Status.PartiallyReleased,
            "NOT_REFUNDABLE"
        );
        require(block.timestamp > inv.deadline, "NOT_EXPIRED");

        uint256 remaining = inv.totalAmount - inv.releasedAmount;
        require(remaining > 0, "NOTHING_TO_REFUND");

        inv.status = Status.Refunded;
        require(token.transfer(inv.payer, remaining), "REFUND_TRANSFER_FAILED");

        emit InvoiceRefunded(invoiceId, inv.payer, remaining);
    }

    function getInvoice(uint256 invoiceId) external view returns (Invoice memory) {
        return _invoices[invoiceId];
    }

    function getPayerInvoices(address payer) external view returns (uint256[] memory) {
        return _payerInvoices[payer];
    }

    function getPayeeInvoices(address payee) external view returns (uint256[] memory) {
        return _payeeInvoices[payee];
    }

    function invoiceCount() external view returns (uint256) {
        return nextInvoiceId - 1;
    }
}
